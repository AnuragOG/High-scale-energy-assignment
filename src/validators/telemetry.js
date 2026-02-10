const Joi = require('joi');

// Meter telemetry validation schema
const meterTelemetrySchema = Joi.object({
  meterId: Joi.string()
    .pattern(/^[A-Z0-9_-]+$/)
    .min(3)
    .max(50)
    .required()
    .messages({
      'string.pattern.base': 'meterId must contain only uppercase letters, numbers, hyphens, and underscores',
      'any.required': 'meterId is required'
    }),
  kwhConsumedAc: Joi.number()
    .positive()
    .precision(4)
    .max(10000)
    .required()
    .messages({
      'number.positive': 'kwhConsumedAc must be positive',
      'any.required': 'kwhConsumedAc is required'
    }),
  voltage: Joi.number()
    .positive()
    .min(100)
    .max(500)
    .precision(2)
    .required()
    .messages({
      'number.min': 'voltage must be at least 100V',
      'number.max': 'voltage must not exceed 500V',
      'any.required': 'voltage is required'
    }),
  timestamp: Joi.date()
    .iso()
    .max('now')
    .required()
    .messages({
      'date.max': 'timestamp cannot be in the future',
      'any.required': 'timestamp is required'
    })
});

// Vehicle telemetry validation schema
const vehicleTelemetrySchema = Joi.object({
  vehicleId: Joi.string()
    .pattern(/^[A-Z0-9_-]+$/)
    .min(3)
    .max(50)
    .required()
    .messages({
      'string.pattern.base': 'vehicleId must contain only uppercase letters, numbers, hyphens, and underscores',
      'any.required': 'vehicleId is required'
    }),
  soc: Joi.number()
    .min(0)
    .max(100)
    .precision(2)
    .required()
    .messages({
      'number.min': 'soc must be between 0 and 100',
      'number.max': 'soc must be between 0 and 100',
      'any.required': 'soc (State of Charge) is required'
    }),
  kwhDeliveredDc: Joi.number()
    .positive()
    .precision(4)
    .max(10000)
    .required()
    .messages({
      'number.positive': 'kwhDeliveredDc must be positive',
      'any.required': 'kwhDeliveredDc is required'
    }),
  batteryTemp: Joi.number()
    .min(-40)
    .max(80)
    .precision(2)
    .optional()
    .messages({
      'number.min': 'batteryTemp must be above -40°C',
      'number.max': 'batteryTemp must not exceed 80°C'
    }),
  timestamp: Joi.date()
    .iso()
    .max('now')
    .required()
    .messages({
      'date.max': 'timestamp cannot be in the future',
      'any.required': 'timestamp is required'
    })
});

// Batch ingestion schema (array of telemetry)
const batchMeterSchema = Joi.object({
  telemetry: Joi.array()
    .items(meterTelemetrySchema)
    .min(1)
    .max(1000)
    .required()
    .messages({
      'array.min': 'At least one telemetry record is required',
      'array.max': 'Batch size cannot exceed 1000 records',
      'any.required': 'telemetry array is required'
    })
});

const batchVehicleSchema = Joi.object({
  telemetry: Joi.array()
    .items(vehicleTelemetrySchema)
    .min(1)
    .max(1000)
    .required()
    .messages({
      'array.min': 'At least one telemetry record is required',
      'array.max': 'Batch size cannot exceed 1000 records',
      'any.required': 'telemetry array is required'
    })
});

// Validation middleware factory
const validateBody = (schema) => {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,
      stripUnknown: true
    });

    if (error) {
      const errors = error.details.map(detail => ({
        field: detail.path.join('.'),
        message: detail.message
      }));

      return res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: errors
      });
    }

    req.body = value;
    next();
  };
};

module.exports = {
  meterTelemetrySchema,
  vehicleTelemetrySchema,
  batchMeterSchema,
  batchVehicleSchema,
  validateBody
};
