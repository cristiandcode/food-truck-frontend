
const mongoose = require("mongoose");
const Purchase = require("../models/Purchase");
const Inventory = require("../models/Inventory");

const INVENTORY_KEY = "main";

const roundMoney = (value) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const roundCost = (value) => Number(value.toFixed(8));

const UNIT_CONVERSIONS = {
  kg: { baseUnit: "g", factor: 1000 },
  g: { baseUnit: "g", factor: 1 },
  l: { baseUnit: "ml", factor: 1000 },
  ml: { baseUnit: "ml", factor: 1 },
  unidad: { baseUnit: "unidad", factor: 1 },
};

// ======================================================
// REGISTRAR UNA COMPRA
// ======================================================

const createPurchase = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const {
      clientPurchaseId,
      date,
      supplier = "",
      invoiceNumber = "",
      notes = "",
      items,
      deviceId = null,
    } = req.body;

    if (
      typeof clientPurchaseId !== "string" ||
      !clientPurchaseId.trim()
    ) {
      return res.status(400).json({
        message: "Falta el identificador de la compra.",
      });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        message: "La compra debe contener al menos un producto.",
      });
    }

    const purchaseDate = date ? new Date(date) : new Date();

    if (Number.isNaN(purchaseDate.getTime())) {
      return res.status(400).json({
        message: "La fecha de compra no es válida.",
      });
    }

    const calculatedItems = [];

    for (const item of items) {
      const {
        ingredientId,
        ingredientName,
        category = "",
        packagesCount,
        packageContent,
        purchaseUnit,
        baseUnit,
        yieldPercentage = 100,
        packagePrice,
        vatRate,
        vatDeductible,
      } = item;

      if (
        !ingredientId ||
        typeof ingredientName !== "string" ||
        !ingredientName.trim()
      ) {
        return res.status(400).json({
          message: "Cada artículo debe tener un ingrediente válido.",
        });
      }

      const numericValues = [
        packagesCount,
        packageContent,
        yieldPercentage,
        packagePrice,
        vatRate,
      ];

      if (
        numericValues.some(
          (value) => !Number.isFinite(Number(value))
        )
      ) {
        return res.status(400).json({
          message: `Hay valores numéricos no válidos en ${ingredientName}.`,
        });
      }

      const count = Number(packagesCount);
      const content = Number(packageContent);
      const yieldValue = Number(yieldPercentage);
      const price = Number(packagePrice);
      const vat = Number(vatRate);

      if (
        count <= 0 ||
        content <= 0 ||
        price < 0 ||
        yieldValue <= 0 ||
        yieldValue > 100 ||
        vat < 0 ||
        vat > 100
      ) {
        return res.status(400).json({
          message: `Revisá cantidades, precio, rendimiento e IVA de ${ingredientName}.`,
        });
      }

      if (typeof vatDeductible !== "boolean") {
        return res.status(400).json({
          message: `Indicá si el IVA es deducible para ${ingredientName}.`,
        });
      }

      const conversion = UNIT_CONVERSIONS[purchaseUnit];

      if (!conversion || conversion.baseUnit !== baseUnit) {
        return res.status(400).json({
          message: `Las unidades de compra y de cálculo no coinciden para ${ingredientName}.`,
        });
      }

      const totalGross = roundMoney(count * price);

      const totalVat = roundMoney(
        totalGross * (vat / (100 + vat))
      );

      const totalNet = roundMoney(totalGross - totalVat);

      const effectiveCost = vatDeductible
        ? totalNet
        : totalGross;

      const usableBaseQuantity =
        count *
        content *
        conversion.factor *
        (yieldValue / 100);

      if (
        !Number.isFinite(usableBaseQuantity) ||
        usableBaseQuantity <= 0
      ) {
        return res.status(400).json({
          message: `No se pudo calcular la cantidad aprovechable de ${ingredientName}.`,
        });
      }

      const costPerBaseUnit = roundCost(
        effectiveCost / usableBaseQuantity
      );

      calculatedItems.push({
        ingredientId: String(ingredientId),
        ingredientName: ingredientName.trim(),
        category: String(category || ""),
        packagesCount: count,
        packageContent: content,
        purchaseUnit,
        baseUnit,
        yieldPercentage: yieldValue,
        packagePrice: price,
        vatRate: vat,
        vatDeductible,
        totalGross,
        totalVat,
        totalNet,
        costPerBaseUnit,
        usableBaseQuantity: roundCost(usableBaseQuantity),
      });
    }

    const totalGross = roundMoney(
      calculatedItems.reduce(
        (sum, item) => sum + item.totalGross,
        0
      )
    );

    const totalVat = roundMoney(
      calculatedItems.reduce(
        (sum, item) => sum + item.totalVat,
        0
      )
    );

    const totalNet = roundMoney(
      calculatedItems.reduce(
        (sum, item) => sum + item.totalNet,
        0
      )
    );

    let result;

    await session.withTransaction(async () => {
      const existingPurchase = await Purchase.findOne({
        clientPurchaseId: clientPurchaseId.trim(),
      }).session(session);

      if (existingPurchase) {
        result = {
          duplicate: true,
          purchase: existingPurchase,
        };

        return;
      }

      const inventory = await Inventory.findOne({
        inventoryKey: INVENTORY_KEY,
        initialized: true,
      }).session(session);

      if (!inventory) {
        const error = new Error(
          "El inventario compartido todavía no está inicializado."
        );
        error.status = 409;
        throw error;
      }

      for (const item of calculatedItems) {
        const ingredient = inventory.ingredients.find(
          (entry) => entry.id === item.ingredientId
        );

        if (!ingredient) {
          const error = new Error(
            `El ingrediente "${item.ingredientName}" no existe en el inventario compartido.`
          );
          error.status = 400;
          throw error;
        }
      }

      const [purchase] = await Purchase.create(
        [
          {
            clientPurchaseId: clientPurchaseId.trim(),
            date: purchaseDate,
            supplier: String(supplier || "").trim(),
            invoiceNumber: String(invoiceNumber || "").trim(),
            notes: String(notes || "").trim(),
            items: calculatedItems,
            totalGross,
            totalVat,
            totalNet,
            deviceId: deviceId ? String(deviceId) : null,
          },
        ],
        { session }
      );

      let inventoryChanged = false;

      for (const item of calculatedItems) {
        const ingredient = inventory.ingredients.find(
          (entry) => entry.id === item.ingredientId
        );

        const previousCostDate = ingredient.costUpdatedAt
          ? new Date(ingredient.costUpdatedAt)
          : null;

        const isNewerOrEqual =
          !previousCostDate ||
          purchaseDate.getTime() >= previousCostDate.getTime();

        if (!isNewerOrEqual) {
          continue;
        }

        ingredient.supplier = String(supplier || "").trim();
        ingredient.purchasePrice = item.packagePrice;
        ingredient.purchaseVatRate = item.vatRate;
        ingredient.purchaseVatDeductible = item.vatDeductible;
        ingredient.purchaseQuantity = item.packageContent;
        ingredient.purchaseUnit = item.purchaseUnit;
        ingredient.baseUnit = item.baseUnit;
        ingredient.yieldPercentage = item.yieldPercentage;
        ingredient.costPerBaseUnit = item.costPerBaseUnit;
        ingredient.costUpdatedAt = purchaseDate;

        inventoryChanged = true;
      }

      if (inventoryChanged) {
        inventory.markModified("ingredients");
        await inventory.save({ session });
      }

      result = {
        duplicate: false,
        purchase,
        inventoryUpdated: inventoryChanged,
      };
    });

    return res.status(result.duplicate ? 200 : 201).json({
      message: result.duplicate
        ? "La compra ya estaba registrada."
        : "Compra registrada y costes de inventario actualizados correctamente.",
      duplicate: result.duplicate,
      inventoryUpdated: result.inventoryUpdated || false,
      purchase: result.purchase,
    });
  } catch (error) {
    if (error.code === 11000) {
      try {
        const existingPurchase = await Purchase.findOne({
          clientPurchaseId: req.body.clientPurchaseId,
        });

        if (existingPurchase) {
          return res.status(200).json({
            message: "La compra ya estaba registrada.",
            duplicate: true,
            inventoryUpdated: false,
            purchase: existingPurchase,
          });
        }
      } catch (lookupError) {
        console.error(
          "Error buscando compra duplicada:",
          lookupError
        );
      }
    }

    if (error.status) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    console.error("Error al registrar compra:", error);

    return res.status(500).json({
      message: "Error interno al registrar la compra.",
    });
  } finally {
    await session.endSession();
  }
};

// ======================================================
// CONSULTAR HISTORIAL
// ======================================================

const getPurchases = async (req, res) => {
  try {
    const purchases = await Purchase.find()
      .sort({ date: -1, createdAt: -1 })
      .limit(500)
      .lean();

    return res.status(200).json({
      purchases,
    });
  } catch (error) {
    console.error("Error al obtener compras:", error);

    return res.status(500).json({
      message: "Error al consultar el historial de compras.",
    });
  }
};

// ======================================================
// ELIMINAR TODO EL HISTORIAL
// ======================================================

const deleteAllPurchases = async (req, res) => {
  try {
    const result = await Purchase.deleteMany({});

    console.log(
      `Historial de compras eliminado. Registros: ${result.deletedCount || 0}`
    );

    return res.status(200).json({
      message: "Historial de compras eliminado correctamente.",
      deletedCount: result.deletedCount || 0,
    });
  } catch (error) {
    console.error(
      "Error al eliminar el historial de compras:",
      error
    );

    return res.status(500).json({
      message: "No se pudo eliminar el historial de compras.",
    });
  }
};

module.exports = {
  createPurchase,
  getPurchases,
  deleteAllPurchases,
};
