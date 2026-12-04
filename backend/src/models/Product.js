const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    // ID numérico compatible con el TPV y las ventas.
    id: {
      type: Number,
      required: true,
      unique: true,
      min: 1,
    },

    // Identificador estable compartido entre dispositivos.
    clientProductId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    price: {
      type: Number,
      required: true,
      min: 0,
    },

    // Coste total manual por unidad para productos sin receta.
    // Si el producto tiene receta, Rentabilidad debe priorizar
    // el coste histórico calculado desde Almacén.
    manualUnitCost: {
      type: Number,
      default: null,
      min: 0,
    },

    category: {
      type: String,
      required: true,
      trim: true,
    },

    emoji: {
      type: String,
      default: "📦",
    },

    active: {
      type: Boolean,
      default: true,
    },

    // Elegibilidad para descuento de jubilados y pensionados.
    seniorDiscountEligible: {
      type: Boolean,
      default: false,
    },

    // Eliminación lógica del producto.
    deleted: {
      type: Boolean,
      default: false,
    },

    deletedAt: {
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

module.exports = mongoose.model("Product", productSchema);