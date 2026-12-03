
const mongoose = require("mongoose");

// Datos de coste y compra de cada ingrediente o consumible.
const ingredientSchema = new mongoose.Schema(
  {
    // Identificación existente.
    id: {
      type: String,
      required: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    unit: {
      type: String,
      default: "unidad",
    },

    // Clasificación.
    category: {
      type: String,
      default: "",
      trim: true,
    },

    // Proveedor habitual.
    supplier: {
      type: String,
      default: "",
      trim: true,
    },

    // Precio del paquete de compra, IVA incluido.
    purchasePrice: {
      type: Number,
      min: 0,
      default: null,
    },

    // Tipo impositivo de la compra.
    purchaseVatRate: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },

    // Indica si el IVA soportado es deducible.
    purchaseVatDeductible: {
      type: Boolean,
      default: null,
    },

    // Contenido del paquete comprado.
    purchaseQuantity: {
      type: Number,
      min: 0,
      default: null,
    },

    // Unidad en la que se expresa el contenido del paquete.
    purchaseUnit: {
      type: String,
      enum: ["kg", "g", "l", "ml", "unidad"],
      default: null,
    },

    // Unidad utilizada en las recetas.
    baseUnit: {
      type: String,
      enum: ["g", "ml", "unidad"],
      default: null,
    },

    // Porcentaje aprovechable del producto comprado.
    // Ejemplo: 95 significa que aprovechamos el 95 %.
    yieldPercentage: {
      type: Number,
      min: 0,
      max: 100,
      default: 100,
    },

    // Coste neto por unidad de consumo (g, ml o unidad).
    // Se calculará a partir de los datos de compra.
    costPerBaseUnit: {
      type: Number,
      min: 0,
      default: null,
    },

    // Fecha de la última actualización del coste.
    costUpdatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    _id: false,
  }
);

// Documento único con el inventario compartido de Lubinin.
const inventorySchema = new mongoose.Schema(
  {
    inventoryKey: {
      type: String,
      required: true,
      unique: true,
      default: "main",
    },

    ingredients: {
      type: [ingredientSchema],
      default: [],
    },

    recipes: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    revision: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Distingue un inventario nunca migrado de uno
    // que fue inicializado y después quedó vacío.
    initialized: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Inventory", inventorySchema);
