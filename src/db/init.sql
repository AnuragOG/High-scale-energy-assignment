-- ============================================================================
-- HIGH-SCALE ENERGY INGESTION ENGINE - DATABASE SCHEMA
-- ============================================================================
-- Architecture: Hot/Cold Data Separation
-- Hot: Current state for real-time dashboards (UPSERT strategy)
-- Cold: Historical audit trail for analytics (INSERT-only, time-series optimized)
-- ============================================================================

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_stat_statements";

-- ============================================================================
-- DEVICE REGISTRY (Metadata)
-- ============================================================================

CREATE TABLE meters (
    meter_id VARCHAR(50) PRIMARY KEY,
    location VARCHAR(255),
    capacity_kwh DECIMAL(10, 2),
    installed_at TIMESTAMPTZ DEFAULT NOW(),
    status VARCHAR(20) DEFAULT 'active',
    metadata JSONB DEFAULT '{}'
);

CREATE TABLE vehicles (
    vehicle_id VARCHAR(50) PRIMARY KEY,
    make VARCHAR(50),
    model VARCHAR(50),
    battery_capacity_kwh DECIMAL(10, 2),
    registered_at TIMESTAMPTZ DEFAULT NOW(),
    status VARCHAR(20) DEFAULT 'active',
    metadata JSONB DEFAULT '{}'
);

-- ============================================================================
-- HOT STORE: Current State (UPSERT Pattern)
-- ============================================================================
-- Purpose: Fast lookups for dashboards showing "current" status
-- Strategy: Single row per device, atomically updated on each telemetry event
-- Performance: O(1) lookup, no table scans

CREATE TABLE meter_current_state (
    meter_id VARCHAR(50) PRIMARY KEY REFERENCES meters(meter_id) ON DELETE CASCADE,
    kwh_consumed_ac DECIMAL(12, 4) NOT NULL,
    voltage DECIMAL(8, 2) NOT NULL,
    last_reading_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    reading_count BIGINT DEFAULT 1
);

CREATE TABLE vehicle_current_state (
    vehicle_id VARCHAR(50) PRIMARY KEY REFERENCES vehicles(vehicle_id) ON DELETE CASCADE,
    soc DECIMAL(5, 2) NOT NULL CHECK (soc >= 0 AND soc <= 100),
    kwh_delivered_dc DECIMAL(12, 4) NOT NULL,
    battery_temp_celsius DECIMAL(5, 2),
    last_reading_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    reading_count BIGINT DEFAULT 1,
    charging_status VARCHAR(20) DEFAULT 'unknown'
);

-- Indexes for current state (minimal, as these are single-row lookups)
CREATE INDEX idx_meter_current_updated ON meter_current_state(updated_at DESC);
CREATE INDEX idx_vehicle_current_updated ON vehicle_current_state(updated_at DESC);

-- ============================================================================
-- COLD STORE: Historical Time-Series (INSERT-only Pattern)
-- ============================================================================
-- Purpose: Immutable audit trail for analytics, reporting, and compliance
-- Strategy: Append-only, partitioned by time for efficient range queries
-- Performance: Optimized for write throughput and time-range scans

-- Meter Telemetry History (Partitioned by day)
CREATE TABLE meter_telemetry_history (
    id BIGSERIAL,
    meter_id VARCHAR(50) NOT NULL,
    kwh_consumed_ac DECIMAL(12, 4) NOT NULL,
    voltage DECIMAL(8, 2) NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL,
    ingested_at TIMESTAMPTZ DEFAULT NOW()
) PARTITION BY RANGE (recorded_at);

-- Vehicle Telemetry History (Partitioned by day)
CREATE TABLE vehicle_telemetry_history (
    id BIGSERIAL,
    vehicle_id VARCHAR(50) NOT NULL,
    soc DECIMAL(5, 2) NOT NULL,
    kwh_delivered_dc DECIMAL(12, 4) NOT NULL,
    battery_temp_celsius DECIMAL(5, 2),
    recorded_at TIMESTAMPTZ NOT NULL,
    ingested_at TIMESTAMPTZ DEFAULT NOW()
) PARTITION BY RANGE (recorded_at);

-- ============================================================================
-- PARTITION CREATION HELPER FUNCTION
-- ============================================================================
-- Auto-creates daily partitions for the next 7 days
-- Should be called by a daily cron job or scheduler

CREATE OR REPLACE FUNCTION create_daily_partitions()
RETURNS void AS $$
DECLARE
    start_date DATE;
    end_date DATE;
    partition_name TEXT;
BEGIN
    -- Create partitions for the next 7 days
    FOR i IN 0..7 LOOP
        start_date := CURRENT_DATE + i;
        end_date := start_date + 1;
        
        -- Meter telemetry partition
        partition_name := 'meter_telemetry_history_' || TO_CHAR(start_date, 'YYYY_MM_DD');
        IF NOT EXISTS (
            SELECT 1 FROM pg_class WHERE relname = partition_name
        ) THEN
            EXECUTE format(
                'CREATE TABLE %I PARTITION OF meter_telemetry_history
                FOR VALUES FROM (%L) TO (%L)',
                partition_name, start_date, end_date
            );
            EXECUTE format(
                'CREATE INDEX %I ON %I (meter_id, recorded_at DESC)',
                partition_name || '_idx', partition_name
            );
            RAISE NOTICE 'Created partition: %', partition_name;
        END IF;
        
        -- Vehicle telemetry partition
        partition_name := 'vehicle_telemetry_history_' || TO_CHAR(start_date, 'YYYY_MM_DD');
        IF NOT EXISTS (
            SELECT 1 FROM pg_class WHERE relname = partition_name
        ) THEN
            EXECUTE format(
                'CREATE TABLE %I PARTITION OF vehicle_telemetry_history
                FOR VALUES FROM (%L) TO (%L)',
                partition_name, start_date, end_date
            );
            EXECUTE format(
                'CREATE INDEX %I ON %I (vehicle_id, recorded_at DESC)',
                partition_name || '_idx', partition_name
            );
            RAISE NOTICE 'Created partition: %', partition_name;
        END IF;
    END LOOP;
END;
$$ LANGUAGE plpgsql;

-- Create initial partitions
SELECT create_daily_partitions();

-- ============================================================================
-- MATERIALIZED VIEW: Pre-aggregated Analytics (Hourly Rollups)
-- ============================================================================
-- Purpose: Avoid scanning billions of rows for 24-hour analytics
-- Strategy: Hourly pre-aggregation, refreshed periodically
-- Performance: O(24) rows scanned instead of O(1440) for minute-level data

CREATE MATERIALIZED VIEW vehicle_hourly_performance AS
SELECT 
    v.vehicle_id,
    DATE_TRUNC('hour', v.recorded_at) AS hour_bucket,
    AVG(v.soc) AS avg_soc,
    MAX(v.soc) AS max_soc,
    MIN(v.soc) AS min_soc,
    SUM(v.kwh_delivered_dc) AS total_kwh_delivered_dc,
    AVG(v.battery_temp_celsius) AS avg_battery_temp,
    COUNT(*) AS reading_count,
    -- Correlated meter data (joined by time window)
    SUM(m.kwh_consumed_ac) AS total_kwh_consumed_ac
FROM 
    vehicle_telemetry_history v
LEFT JOIN 
    meter_telemetry_history m 
    ON DATE_TRUNC('hour', v.recorded_at) = DATE_TRUNC('hour', m.recorded_at)
    AND v.recorded_at BETWEEN m.recorded_at - INTERVAL '5 minutes' 
                          AND m.recorded_at + INTERVAL '5 minutes'
WHERE 
    v.recorded_at >= NOW() - INTERVAL '7 days'
GROUP BY 
    v.vehicle_id, 
    DATE_TRUNC('hour', v.recorded_at);

-- Index on materialized view for fast vehicle + time lookups
CREATE INDEX idx_vehicle_hourly_perf_lookup 
ON vehicle_hourly_performance (vehicle_id, hour_bucket DESC);

-- ============================================================================
-- OPTIMIZED FUNCTION: 24-Hour Performance Summary
-- ============================================================================
-- Returns aggregated performance metrics without full table scan
-- Uses materialized view for most data, supplements with current state

CREATE OR REPLACE FUNCTION get_vehicle_24h_performance(p_vehicle_id VARCHAR)
RETURNS TABLE (
    vehicle_id VARCHAR,
    period_start TIMESTAMPTZ,
    period_end TIMESTAMPTZ,
    total_kwh_consumed_ac NUMERIC,
    total_kwh_delivered_dc NUMERIC,
    efficiency_ratio NUMERIC,
    avg_battery_temp NUMERIC,
    readings_count BIGINT,
    current_soc NUMERIC,
    performance_grade VARCHAR
) AS $$
BEGIN
    RETURN QUERY
    WITH hourly_agg AS (
        SELECT 
            SUM(total_kwh_consumed_ac) AS kwh_ac,
            SUM(total_kwh_delivered_dc) AS kwh_dc,
            AVG(avg_battery_temp) AS avg_temp,
            SUM(reading_count) AS readings
        FROM 
            vehicle_hourly_performance
        WHERE 
            vehicle_hourly_performance.vehicle_id = p_vehicle_id
            AND hour_bucket >= NOW() - INTERVAL '24 hours'
    ),
    current_state AS (
        SELECT soc AS current_soc_value
        FROM vehicle_current_state
        WHERE vehicle_current_state.vehicle_id = p_vehicle_id
    )
    SELECT 
        p_vehicle_id::VARCHAR,
        (NOW() - INTERVAL '24 hours')::TIMESTAMPTZ AS period_start,
        NOW()::TIMESTAMPTZ AS period_end,
        COALESCE(h.kwh_ac, 0)::NUMERIC AS total_kwh_consumed_ac,
        COALESCE(h.kwh_dc, 0)::NUMERIC AS total_kwh_delivered_dc,
        CASE 
            WHEN COALESCE(h.kwh_ac, 0) > 0 
            THEN ROUND((h.kwh_dc / h.kwh_ac * 100)::NUMERIC, 2)
            ELSE 0
        END AS efficiency_ratio,
        ROUND(COALESCE(h.avg_temp, 0)::NUMERIC, 2) AS avg_battery_temp,
        COALESCE(h.readings, 0)::BIGINT AS readings_count,
        COALESCE(c.current_soc_value, 0)::NUMERIC AS current_soc,
        CASE 
            WHEN (h.kwh_dc / NULLIF(h.kwh_ac, 0) * 100) >= 90 THEN 'Excellent'
            WHEN (h.kwh_dc / NULLIF(h.kwh_ac, 0) * 100) >= 85 THEN 'Good'
            WHEN (h.kwh_dc / NULLIF(h.kwh_ac, 0) * 100) >= 80 THEN 'Fair'
            ELSE 'Poor - Check Hardware'
        END::VARCHAR AS performance_grade
    FROM 
        hourly_agg h
    CROSS JOIN 
        current_state c;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- REFRESH STRATEGY: Materialized View
-- ============================================================================
-- This should be called every hour by a scheduler
CREATE OR REPLACE FUNCTION refresh_hourly_performance()
RETURNS void AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY vehicle_hourly_performance;
    RAISE NOTICE 'Refreshed vehicle_hourly_performance at %', NOW();
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- INDEXES FOR QUERY OPTIMIZATION
-- ============================================================================

-- Historical data: Time-range queries
CREATE INDEX idx_meter_history_time ON meter_telemetry_history (recorded_at DESC);
CREATE INDEX idx_vehicle_history_time ON vehicle_telemetry_history (recorded_at DESC);

-- Historical data: Device-specific queries
CREATE INDEX idx_meter_history_device_time ON meter_telemetry_history (meter_id, recorded_at DESC);
CREATE INDEX idx_vehicle_history_device_time ON vehicle_telemetry_history (vehicle_id, recorded_at DESC);

-- ============================================================================
-- MONITORING & STATISTICS
-- ============================================================================

CREATE TABLE ingestion_stats (
    id SERIAL PRIMARY KEY,
    telemetry_type VARCHAR(20) NOT NULL,
    records_ingested BIGINT NOT NULL,
    batch_duration_ms INTEGER,
    errors_count INTEGER DEFAULT 0,
    recorded_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_ingestion_stats_time ON ingestion_stats (recorded_at DESC);

-- ============================================================================
-- DATA RETENTION POLICY
-- ============================================================================
-- Function to drop old partitions (e.g., older than 90 days)

CREATE OR REPLACE FUNCTION drop_old_partitions(retention_days INTEGER DEFAULT 90)
RETURNS void AS $$
DECLARE
    partition_name TEXT;
    cutoff_date DATE;
BEGIN
    cutoff_date := CURRENT_DATE - retention_days;
    
    FOR partition_name IN 
        SELECT tablename 
        FROM pg_tables 
        WHERE schemaname = 'public' 
        AND (tablename LIKE 'meter_telemetry_history_%' 
             OR tablename LIKE 'vehicle_telemetry_history_%')
        AND tablename < 'meter_telemetry_history_' || TO_CHAR(cutoff_date, 'YYYY_MM_DD')
    LOOP
        EXECUTE format('DROP TABLE IF EXISTS %I', partition_name);
        RAISE NOTICE 'Dropped old partition: %', partition_name;
    END LOOP;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- SUMMARY
-- ============================================================================
-- This schema implements a dual-temperature data architecture:
-- 
-- 1. HOT PATH (Current State):
--    - meter_current_state / vehicle_current_state
--    - UPSERT on every telemetry event
--    - O(1) dashboard queries (no table scans)
--
-- 2. COLD PATH (Historical):
--    - meter_telemetry_history / vehicle_telemetry_history
--    - INSERT-only, partitioned by day
--    - Optimized for time-range analytics
--
-- 3. ANALYTICS LAYER:
--    - Materialized view with hourly rollups
--    - Avoids scanning millions of rows
--    - Sub-second 24-hour performance queries
--
-- Expected Performance:
-- - 14.4M records/day (10K devices × 1440 minutes)
-- - Write throughput: ~10K inserts/second (peak)
-- - Dashboard queries: <50ms (hot state)
-- - 24h analytics: <200ms (materialized view)
-- ============================================================================
