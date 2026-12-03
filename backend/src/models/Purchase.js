
const mongoose = require("mongoose");

// Cada línea conserva una fotografía de los datos de compra
// y del coste vigente en el momento de registrar la operación.
const purchaseItemSchema = new mongoose.Schema(
  {
    ingredientId: {
      type: String,
      required: true,
    },

    ingredientName: {
      type: String,
      required: true,
      trim: true,
    },

    category: {
      type: String,
      default: "",
    },

    // Cantidad de paquetes comprados.
    packagesCount: {
      type: Number,
      required: true,
      min: 0.000001,
    },

    // Contenido de cada paquete.
    packageContent: {
      type: Number,
      required: true,
      min: 0.000001,
    },

    purchaseUnit: {
      type: String,
      required: true,
      enum: ["kg", "g", "l", "ml", "unidad"],
    },

    // Unidad utilizada en las recetas.
    baseUnit: {
      type: String,
      required: true,
      enum: ["g", "ml", "unidad"],
    },

    // Rendimiento aprovechable del ingrediente.
    yieldPercentage: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      default: 100,
    },

    // Precio de un paquete, IVA incluido.
    packagePrice: {
      type: Number,
      required: true,
      min: 0,
    },

    // IVA aplicado a la compra.
    vatRate: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },

    vatDeductible: {
      type: Boolean,
      required: true,
    },

    // Totales calculados por el backend.
    totalGross: {
      type: Number,
      required: true,
      min: 0,
    },

    totalVat: {
      type: Number,
      required: true,
      min: 0,
    },

    totalNet: {
      type: Number,
      required: true,
      min: 0,
    },

    // Coste efectivo por unidad de consumo.
    costPerBaseUnit: {
      type: Number,
      required: true,
      min: 0,
    },

    // Cantidad aprovechable expresada en la unidad base.
    usableBaseQuantity: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  {
    _id: false,
  }
);

// Documento de compra.
const purchaseSchema = new mongoose.Schema(
  {
    // Identificador generado por el dispositivo.
    // Permite evitar compras duplicadas al sincronizar.
    clientPurchaseId: {
      type: String,
      required: true,
      trim: true,
    },

    date: {
      type: Date,
      required: true,
      default: Date.now,
    },

    supplier: {
      type: String,
      default: "",
      trim: true,
    },

    invoiceNumber: {
      type: String,
      default: "",
      trim: true,
    },

    notes: {
      type: String,
      default: "",
      trim: true,
    },

    items: {
      type: [purchaseItemSchema],
      required: true,
      validate: {
        validator: (items) =>
          Array.isArray(items) && items.length > 0,
        message: "Una compra debe contener al menos un producto.",
      },
    },

    totalGross: {
      type: Number,
      required: true,
      min: 0,
    },

    totalVat: {
      type: Number,
      required: true,
      min: 0,
    },

    totalNet: {
      type: Number,
      required: true,
      min: 0,
    },

    // completed: compra registrada.
    // cancelled: compra anulada.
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

// Evitar que una misma compra se registre dos veces.
purchaseSchema.index(
  { clientPurchaseId: 1 },
  { unique: true }
);

// Consultas habituales por fecha y estado.
purchaseSchema.index({ date: -1, status: 1 });

module.exports = mongoose.model("Purchase", purchaseSchema);
