const { Pool } = require('pg');
const logger = require('../utils/logger');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  user: process.env.DB_USER || 'fleet_user',
  password: process.env.DB_PASSWORD || 'fleet_pass_2024',
  database: process.env.DB_NAME || 'fleet_energy',
  min: parseInt(process.env.DB_POOL_MIN || '5'),
  max: parseInt(process.env.DB_POOL_MAX || '50'),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  // Performance optimization for high-throughput writes
  statement_timeout: 10000,
});

// Connection event handlers
pool.on('connect', (client) => {
  logger.debug('New database connection established');
});

pool.on('error', (err, client) => {
  logger.error('Unexpected error on idle database client', err);
});

pool.on('remove', (client) => {
  logger.debug('Database connection removed from pool');
});

// Graceful shutdown handler
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, closing database pool');
  await pool.end();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, closing database pool');
  await pool.end();
  process.exit(0);
});

// Health check query
const healthCheck = async () => {
  try {
    const result = await pool.query('SELECT NOW()');
    return { healthy: true, timestamp: result.rows[0].now };
  } catch (error) {
    logger.error('Database health check failed', error);
    return { healthy: false, error: error.message };
  }
};

// Query helper with error handling and timing
const query = async (text, params = []) => {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    
    if (duration > 1000) {
      logger.warn('Slow query detected', { 
        duration, 
        query: text.substring(0, 100) 
      });
    }
    
    return result;
  } catch (error) {
    logger.error('Database query error', { 
      error: error.message, 
      query: text.substring(0, 100) 
    });
    throw error;
  }
};

// Transaction helper
const transaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Batch insert helper for high-throughput ingestion
const batchInsert = async (table, columns, values) => {
  if (values.length === 0) return { rowCount: 0 };
  
  const start = Date.now();
  const placeholders = values.map((_, rowIdx) => {
    const rowPlaceholders = columns.map((_, colIdx) => {
      return `$${rowIdx * columns.length + colIdx + 1}`;
    });
    return `(${rowPlaceholders.join(', ')})`;
  }).join(', ');
  
  const flatValues = values.flat();
  const query = `
    INSERT INTO ${table} (${columns.join(', ')})
    VALUES ${placeholders}
  `;
  
  try {
    const result = await pool.query(query, flatValues);
    const duration = Date.now() - start;
    
    logger.debug('Batch insert completed', { 
      table, 
      rows: result.rowCount, 
      duration 
    });
    
    return result;
  } catch (error) {
    logger.error('Batch insert failed', { 
      table, 
      error: error.message 
    });
    throw error;
  }
};

module.exports = {
  pool,
  query,
  transaction,
  batchInsert,
  healthCheck
};
