
const mongoose = require("mongoose");

// Productos incluidos en una venta
const saleItemSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
    },

    clientProductId: {
      type: String,
      default: null,
    },

    name: {
      type: String,
      required: true,
    },

    emoji: {
      type: String,
      default: "📦",
    },

    price: {
      type: Number,
      required: true,
      min: 0,
    },

    quantity: {
      type: Number,
      required: true,
      min: 1,
    },

    category: {
      type: String,
    },

    seniorDiscountEligible: {
      type: Boolean,
      default: false,
    },

    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    lineTotal: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Fotografía histórica del coste del producto al realizar la venta
    // Incluye coste unitario, coste total y desglose de ingredientes.
    // Se conserva aunque posteriormente cambien las recetas o los precios.
    costSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    _id: false,
    strict: false,
  }
);

// Fotografía del consumo y del coste de ingredientes al realizar la venta
const inventoryConsumptionSchema = new mongoose.Schema(
  {
    ingredientId: {
      type: String,
      required: true,
    },

    name: {
      type: String,
      required: true,
    },

    unit: {
      type: String,
      default: "unidad",
    },

    // Cantidad consumida en la venta
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: (value) =>
          Number.isFinite(value) && value > 0,
        message: "La cantidad consumida debe ser mayor que cero.",
      },
    },

    // Coste por unidad base: g, ml o unidad
    costPerBaseUnit: {
      type: Number,
      min: 0,
      default: null,
    },

    // Coste total de la cantidad consumida
    totalCost: {
      type: Number,
      min: 0,
      default: null,
    },

    // Indica si existía un coste de compra confirmado
    costAvailable: {
      type: Boolean,
      default: false,
    },

    // Fecha de actualización del coste utilizado
    costUpdatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    _id: false,
  }
);

// Información del pago
const paymentDetailsSchema = new mongoose.Schema(
  {
    received: {
      type: Number,
      default: 0,
      min: 0,
    },

    change: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    _id: false,
  }
);

// Modelo principal de ventas
const saleSchema = new mongoose.Schema(
  {
    clientSaleId: {
      type: String,
      required: true,
    },

    saleNumber: {
      type: Number,
      required: true,
      min: 1,
    },

    date: {
      type: Date,
      required: true,
    },

    items: {
      type: [saleItemSchema],
      required: true,
      validate: {
        validator: (items) => items.length > 0,
        message: "Una venta debe contener al menos un producto.",
      },
    },

    // Fotografía histórica del consumo y coste de ingredientes
    inventoryConsumption: {
      type: [inventoryConsumptionSchema],
      default: [],
    },

    subtotal: {
      type: Number,
      min: 0,
      default: 0,
    },

    isSeniorCustomer: {
      type: Boolean,
      default: false,
    },

    discountRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },

    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    total: {
      type: Number,
      required: true,
      min: 0,
    },

    paymentMethod: {
      type: String,
      required: true,
      enum: ["cash", "card"],
    },

    paymentDetails: {
      type: paymentDetailsSchema,
      default: () => ({}),
    },

    status: {
      type: String,
      enum: ["completed", "cancelled"],
      default: "completed",
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    deviceId: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Evita registrar dos veces la misma venta
saleSchema.index(
  { clientSaleId: 1 },
  { unique: true }
);

module.exports = mongoose.model("Sale", saleSchema);
