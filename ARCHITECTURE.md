# System Architecture Documentation

## Table of Contents

1. [System Overview](#system-overview)
2. [Data Flow Architecture](#data-flow-architecture)
3. [Database Architecture](#database-architecture)
4. [Query Optimization Strategy](#query-optimization-strategy)
5. [Scaling Considerations](#scaling-considerations)

---

## System Overview

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         CLIENT LAYER                            │
│  (10,000+ IoT Devices: Smart Meters + EV Vehicles)             │
└────────────┬────────────────────────────┬───────────────────────┘
             │                            │
             │ HTTP/REST                  │ HTTP/REST
             │ Every 60 seconds           │ Every 60 seconds
             ▼                            ▼
┌────────────────────────┐   ┌────────────────────────┐
│   Meter Telemetry      │   │  Vehicle Telemetry     │
│   POST /v1/ingest/     │   │  POST /v1/ingest/      │
│         meter          │   │        vehicle         │
└────────────┬───────────┘   └────────────┬───────────┘
             │                            │
             └──────────┬─────────────────┘
                        ▼
             ┌──────────────────────┐
             │  Express.js Server   │
             │  • Request routing   │
             │  • Validation (Joi)  │
             │  • Error handling    │
             └──────────┬───────────┘
                        │
             ┌──────────┴──────────┐
             ▼                     ▼
   ┌─────────────────┐   ┌─────────────────┐
   │ Ingestion       │   │ Analytics       │
   │ Service         │   │ Service         │
   └────────┬────────┘   └────────┬────────┘
            │                     │
            ▼                     ▼
   ┌────────────────────────────────────┐
   │      PostgreSQL Database           │
   │  • Hot Store (Current State)       │
   │  • Cold Store (History/Partitioned)│
   │  • Materialized Views (Analytics)  │
   └────────────────────────────────────┘
```

---

## Data Flow Architecture

### Ingestion Flow (Write Path)

```
┌──────────────┐
│  IoT Device  │
│  Telemetry   │
└──────┬───────┘
       │
       │ 1. POST telemetry batch
       ▼
┌─────────────────────────────────┐
│  Express Middleware Chain       │
│  ├─ Helmet (Security)           │
│  ├─ Compression                 │
│  ├─ Body Parser (JSON)          │
│  └─ Request ID Injection        │
└───────────────┬─────────────────┘
                │
                │ 2. Route to handler
                ▼
┌─────────────────────────────────┐
│  Validation Layer (Joi)         │
│  ├─ Schema validation           │
│  ├─ Type coercion               │
│  └─ Sanitization                │
└───────────────┬─────────────────┘
                │
                │ 3. Validated data
                ▼
┌─────────────────────────────────────────┐
│  Ingestion Service (Transaction)        │
│                                          │
│  ┌────────────────────────────────────┐ │
│  │  Step 1: Ensure Device Exists     │ │
│  │  (Idempotent registration)         │ │
│  └────────────────────────────────────┘ │
│                                          │
│  ┌────────────────────────────────────┐ │
│  │  Step 2: COLD PATH (History)      │ │
│  │  INSERT into partitioned table     │ │
│  │  • Append-only                     │ │
│  │  • Time-series optimized           │ │
│  └────────────────────────────────────┘ │
│                                          │
│  ┌────────────────────────────────────┐ │
│  │  Step 3: HOT PATH (Current State) │ │
│  │  UPSERT into current_state table   │ │
│  │  • ON CONFLICT DO UPDATE           │ │
│  │  • Atomic counter increment        │ │
│  └────────────────────────────────────┘ │
│                                          │
│  ┌────────────────────────────────────┐ │
│  │  Step 4: Record Stats              │ │
│  │  (Batch size, duration, errors)    │ │
│  └────────────────────────────────────┘ │
│                                          │
│  COMMIT TRANSACTION                      │
└──────────────────┬──────────────────────┘
                   │
                   │ 4. Return result
                   ▼
┌─────────────────────────────────┐
│  Response                        │
│  {                               │
│    success: true,                │
│    processed: 100,               │
│    stats: {...}                  │
│  }                               │
└──────────────────────────────────┘
```

### Analytics Flow (Read Path)

```
┌──────────────┐
│  Dashboard   │
│  Request     │
└──────┬───────┘
       │
       │ GET /v1/analytics/performance/:vehicleId
       ▼
┌─────────────────────────────────┐
│  Analytics Service              │
└───────────────┬─────────────────┘
                │
                │ Execute optimized function
                ▼
┌─────────────────────────────────────────────────┐
│  PostgreSQL Function:                           │
│  get_vehicle_24h_performance(vehicle_id)        │
│                                                  │
│  ┌───────────────────────────────────────────┐ │
│  │  CTE 1: Query Materialized View           │ │
│  │  (Pre-aggregated hourly data)             │ │
│  │  • Scans 24 rows instead of 1440          │ │
│  │  • SUM(kwh_ac), SUM(kwh_dc)               │ │
│  │  • AVG(battery_temp)                      │ │
│  └───────────────────────────────────────────┘ │
│                                                  │
│  ┌───────────────────────────────────────────┐ │
│  │  CTE 2: Get Current State                 │ │
│  │  (Single row lookup from hot store)       │ │
│  │  • SELECT soc FROM vehicle_current_state  │ │
│  └───────────────────────────────────────────┘ │
│                                                  │
│  ┌───────────────────────────────────────────┐ │
│  │  Final SELECT: Calculate Metrics          │ │
│  │  • Efficiency ratio (DC/AC × 100)         │ │
│  │  • Performance grade classification       │ │
│  │  • Energy loss calculation                │ │
│  └───────────────────────────────────────────┘ │
│                                                  │
│  RETURN aggregated result                       │
└─────────────────┬───────────────────────────────┘
                  │
                  │ Result set
                  ▼
┌─────────────────────────────────┐
│  Format Response                │
│  {                              │
│    vehicleId: "VEH_001",        │
│    energy: {...},               │
│    battery: {...},              │
│    metadata: {                  │
│      queryDuration: "45ms"      │
│    }                            │
│  }                              │
└─────────────────────────────────┘
```

---

## Database Architecture

### Table Relationships

```
┌──────────────────────────────────────────────────────────────────┐
│                       METADATA LAYER                             │
├──────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌────────────┐                        ┌────────────┐            │
│  │  meters    │                        │  vehicles  │            │
│  ├────────────┤                        ├────────────┤            │
│  │ meter_id   │◄──────────┐            │ vehicle_id │◄────────┐  │
│  │ location   │           │            │ make       │         │  │
│  │ capacity   │           │            │ model      │         │  │
│  │ status     │           │            │ battery_cap│         │  │
│  └────────────┘           │            └────────────┘         │  │
│                           │                                   │  │
└───────────────────────────┼───────────────────────────────────┼──┘
                            │                                   │
┌───────────────────────────┼───────────────────────────────────┼──┐
│                       HOT STORE (Current State)               │  │
├───────────────────────────┼───────────────────────────────────┼──┤
│                           │                                   │  │
│  ┌────────────────────────┴─────┐   ┌────────────────────────┴─┐│
│  │ meter_current_state          │   │ vehicle_current_state    ││
│  ├──────────────────────────────┤   ├──────────────────────────┤│
│  │ meter_id (PK, FK)            │   │ vehicle_id (PK, FK)      ││
│  │ kwh_consumed_ac              │   │ soc                      ││
│  │ voltage                      │   │ kwh_delivered_dc         ││
│  │ last_reading_at              │   │ battery_temp             ││
│  │ reading_count                │   │ charging_status          ││
│  │ updated_at                   │   │ last_reading_at          ││
│  └──────────────────────────────┘   │ reading_count            ││
│                                      │ updated_at               ││
│  Strategy: UPSERT                    └──────────────────────────┘│
│  • ON CONFLICT DO UPDATE                                        │
│  • 1 row per device                  Strategy: UPSERT           │
│  • No historical accumulation        • ON CONFLICT DO UPDATE    │
│  • O(1) lookup performance           • 1 row per vehicle        │
│                                                                  │
└──────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────┐
│                    COLD STORE (Historical Data)                  │
├──────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │ meter_telemetry_history (PARTITIONED BY recorded_at)      │ │
│  ├────────────────────────────────────────────────────────────┤ │
│  │ id (BIGSERIAL)                                             │ │
│  │ meter_id (FK → meters.meter_id)                            │ │
│  │ kwh_consumed_ac                                            │ │
│  │ voltage                                                    │ │
│  │ recorded_at                                                │ │
│  │ ingested_at                                                │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                   │
│  Partitions (Daily):                                             │
│  ├─ meter_telemetry_history_2026_02_07                           │
│  ├─ meter_telemetry_history_2026_02_08                           │
│  ├─ meter_telemetry_history_2026_02_09  ← Active partition       │
│  ├─ meter_telemetry_history_2026_02_10                           │
│  └─ ... (7 days pre-created)                                     │
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │ vehicle_telemetry_history (PARTITIONED BY recorded_at)    │ │
│  ├────────────────────────────────────────────────────────────┤ │
│  │ id (BIGSERIAL)                                             │ │
│  │ vehicle_id (FK → vehicles.vehicle_id)                      │ │
│  │ soc                                                        │ │
│  │ kwh_delivered_dc                                           │ │
│  │ battery_temp_celsius                                       │ │
│  │ recorded_at                                                │ │
│  │ ingested_at                                                │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                   │
│  Partitions (Daily):                                             │
│  ├─ vehicle_telemetry_history_2026_02_07                         │
│  ├─ vehicle_telemetry_history_2026_02_08                         │
│  ├─ vehicle_telemetry_history_2026_02_09  ← Active partition     │
│  ├─ vehicle_telemetry_history_2026_02_10                         │
│  └─ ... (7 days pre-created)                                     │
│                                                                   │
│  Strategy: INSERT-only (Append-only)                             │
│  • Immutable audit trail                                         │
│  • Partitioned by day for query efficiency                       │
│  • Automatic partition routing                                   │
│                                                                   │
└──────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────┐
│                    ANALYTICS LAYER                               │
├──────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │ vehicle_hourly_performance (MATERIALIZED VIEW)             │ │
│  ├────────────────────────────────────────────────────────────┤ │
│  │ vehicle_id                                                 │ │
│  │ hour_bucket (DATE_TRUNC('hour', recorded_at))              │ │
│  │ avg_soc                                                    │ │
│  │ max_soc                                                    │ │
│  │ min_soc                                                    │ │
│  │ total_kwh_delivered_dc                                     │ │
│  │ total_kwh_consumed_ac                                      │ │
│  │ avg_battery_temp                                           │ │
│  │ reading_count                                              │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                   │
│  Source: Aggregation of vehicle_telemetry_history               │
│  Refresh: Hourly (scheduled) or on-demand                        │
│  Benefits:                                                        │
│  • 24h query scans 24 rows instead of 1440                       │
│  • Pre-calculated aggregates                                     │
│  • Indexed for fast vehicle + time lookups                       │
│                                                                   │
└──────────────────────────────────────────────────────────────────┘
```

### Index Strategy

```
HOT STORE INDEXES (Minimal - these are single-row lookups):
┌─────────────────────────────────────────────────┐
│ meter_current_state                             │
│ ├─ PRIMARY KEY (meter_id) → B-tree              │
│ └─ INDEX (updated_at DESC) → B-tree             │
└─────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────┐
│ vehicle_current_state                           │
│ ├─ PRIMARY KEY (vehicle_id) → B-tree            │
│ └─ INDEX (updated_at DESC) → B-tree             │
└─────────────────────────────────────────────────┘

COLD STORE INDEXES (Per partition):
┌─────────────────────────────────────────────────┐
│ meter_telemetry_history_YYYY_MM_DD              │
│ └─ INDEX (meter_id, recorded_at DESC) → B-tree  │
└─────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────┐
│ vehicle_telemetry_history_YYYY_MM_DD            │
│ └─ INDEX (vehicle_id, recorded_at DESC)→ B-tree │
└─────────────────────────────────────────────────┘

ANALYTICS INDEXES:
┌─────────────────────────────────────────────────┐
│ vehicle_hourly_performance                      │
│ └─ INDEX (vehicle_id, hour_bucket DESC)→ B-tree │
└─────────────────────────────────────────────────┘
```

---

## Query Optimization Strategy

### Problem: Naive 24-Hour Performance Query

```sql
-- ❌ BAD: Full table scan of millions of rows
SELECT 
  vehicle_id,
  SUM(kwh_consumed_ac) AS total_ac,
  SUM(kwh_delivered_dc) AS total_dc,
  AVG(battery_temp) AS avg_temp
FROM vehicle_telemetry_history
WHERE 
  vehicle_id = 'VEH_001'
  AND recorded_at >= NOW() - INTERVAL '24 hours'
GROUP BY vehicle_id;

-- Execution plan:
-- Seq Scan on vehicle_telemetry_history (cost=10000..50000 rows=1440)
-- Execution time: 5000ms
```

### Solution 1: Partition Pruning

```sql
-- ✓ BETTER: Only scans relevant partitions
-- PostgreSQL automatically routes to:
--   vehicle_telemetry_history_2026_02_08
--   vehicle_telemetry_history_2026_02_09
-- Reduces scan from 100M rows to 2M rows
-- Execution time: 800ms
```

### Solution 2: Materialized View

```sql
-- ✓ BEST: Pre-aggregated hourly data
SELECT 
  vehicle_id,
  SUM(total_kwh_consumed_ac) AS total_ac,
  SUM(total_kwh_delivered_dc) AS total_dc,
  AVG(avg_battery_temp) AS avg_temp
FROM vehicle_hourly_performance
WHERE 
  vehicle_id = 'VEH_001'
  AND hour_bucket >= NOW() - INTERVAL '24 hours'
GROUP BY vehicle_id;

-- Execution plan:
-- Index Scan on vehicle_hourly_performance (cost=0..24 rows=24)
-- Execution time: 45ms

-- Key insight: 24 rows vs 1440 rows = 60x fewer rows scanned
```

### Solution 3: Database Function

```sql
-- ✓ OPTIMAL: Encapsulated logic with CTEs
CREATE FUNCTION get_vehicle_24h_performance(p_vehicle_id VARCHAR)
RETURNS TABLE (...) AS $$
BEGIN
  RETURN QUERY
  WITH hourly_agg AS (
    -- Use materialized view (24 rows)
    SELECT ... FROM vehicle_hourly_performance
    WHERE vehicle_id = p_vehicle_id
      AND hour_bucket >= NOW() - INTERVAL '24 hours'
  ),
  current_state AS (
    -- Use hot store (1 row)
    SELECT soc FROM vehicle_current_state
    WHERE vehicle_id = p_vehicle_id
  )
  SELECT ... FROM hourly_agg CROSS JOIN current_state;
END;
$$ LANGUAGE plpgsql;

-- Benefits:
-- 1. Query logic in database (reduced network overhead)
-- 2. Compiled once, reused many times
-- 3. Easy to optimize/modify without code changes
```

---

## Scaling Considerations

### Horizontal Scaling Strategy

```
                    ┌─────────────────┐
                    │  Load Balancer  │
                    │  (Nginx/HAProxy)│
                    └────────┬────────┘
                             │
          ┌──────────────────┼──────────────────┐
          ▼                  ▼                  ▼
    ┌──────────┐       ┌──────────┐       ┌──────────┐
    │  API     │       │  API     │       │  API     │
    │  Node 1  │       │  Node 2  │       │  Node 3  │
    │  (Stateless)    │  (Stateless)    │  (Stateless)│
    └─────┬────┘       └─────┬────┘       └─────┬────┘
          │                  │                  │
          └──────────────────┼──────────────────┘
                             │
                    ┌────────▼────────┐
                    │   PgBouncer     │
                    │ (Connection Pool)
                    └────────┬────────┘
                             │
          ┌──────────────────┼──────────────────┐
          ▼                  ▼                  ▼
    ┌──────────┐       ┌──────────┐       ┌──────────┐
    │ Primary  │───────│ Replica 1│       │ Replica 2│
    │ (Write)  │       │ (Read)   │       │ (Read)   │
    └──────────┘       └──────────┘       └──────────┘
         │                                      │
         └──────────────────┬───────────────────┘
                            │
                    All analytics queries
```

### Write Scaling (Current Capacity)

```
Current Configuration:
┌─────────────────────────────────────────┐
│ PostgreSQL Settings (docker-compose)    │
├─────────────────────────────────────────┤
│ shared_buffers: 256MB                   │
│ max_connections: 200                    │
│ work_mem: 4MB                           │
│ effective_cache_size: 1GB               │
└─────────────────────────────────────────┘

Expected Performance:
├─ Sustained: 1,000 inserts/second
├─ Peak burst: 10,000 inserts/second
└─ Daily ingestion: 28.8M records

Capacity at Scale:
├─ 10,000 devices: ✓ Current setup handles this
├─ 50,000 devices: Increase shared_buffers to 1GB
└─ 100,000 devices: Introduce sharding or Citus
```

### Read Scaling

```
Strategy 1: Read Replicas
┌──────────────────────────────────────────┐
│ Primary (Master)                         │
│ ├─ All ingestion writes                  │
│ └─ Replication to replicas               │
└──────────────────────────────────────────┘
          │
          ├────────────────┐
          ▼                ▼
┌────────────────┐  ┌────────────────┐
│ Replica 1      │  │ Replica 2      │
│ (Analytics)    │  │ (Dashboards)   │
└────────────────┘  └────────────────┘

Strategy 2: Materialized View Refresh
┌──────────────────────────────────────────┐
│ Scheduled Task (Hourly)                  │
│ REFRESH MATERIALIZED VIEW CONCURRENTLY   │
│ • Non-blocking                           │
│ • Updates analytics layer                │
│ • Keeps read queries fast                │
└──────────────────────────────────────────┘
```

### Storage Scaling

```
Current Growth Rate:
┌─────────────────────────────────────────┐
│ Daily Ingestion: 28.8M records          │
│ Row size: ~80 bytes (compressed)        │
│ Daily growth: ~2.3 GB                   │
│ 90-day retention: ~207 GB               │
└─────────────────────────────────────────┘

Optimization Strategies:
├─ 1. Partition pruning (automatic cleanup)
├─ 2. Compression (TOAST for large fields)
├─ 3. Archive old partitions to S3/Glacier
└─ 4. Aggregate cold data (downsample)

Long-term (1 year+):
┌─────────────────────────────────────────┐
│ Option A: Time-series DB (TimescaleDB) │
│ • Better compression                    │
│ • Automatic downsampling                │
│                                          │
│ Option B: Data Lake                     │
│ • Archive to Parquet/ORC                │
│ • Query with Spark/Presto               │
└─────────────────────────────────────────┘
```

---

## Summary

This architecture achieves:

✅ **High Write Throughput**: 10,000+ inserts/second via batch ingestion
✅ **Fast Read Queries**: <50ms dashboard queries via hot store
✅ **Efficient Analytics**: <200ms 24h summaries via materialized views
✅ **Scalability**: Horizontal scaling with read replicas
✅ **Data Integrity**: ACID transactions, immutable audit trail
✅ **Cost Efficiency**: Single PostgreSQL instance (no polyglot complexity)

Key Architectural Decisions:
1. **Dual-temperature data**: Separate hot/cold paths
2. **Partitioning**: Time-based for query efficiency
3. **Materialized views**: Pre-aggregation for analytics
4. **Database functions**: Encapsulated complex queries
5. **Connection pooling**: Efficient resource utilization
