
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

function createHttpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// ======================================================
// VALIDAR Y CALCULAR LAS LÍNEAS DE UNA COMPRA
// ======================================================

function calculatePurchaseItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw createHttpError(
      "La compra debe contener al menos un producto."
    );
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
    } = item || {};

    if (
      !ingredientId ||
      typeof ingredientName !== "string" ||
      !ingredientName.trim()
    ) {
      throw createHttpError(
        "Cada artículo debe tener un ingrediente válido."
      );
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
      throw createHttpError(
        `Hay valores numéricos no válidos en ${ingredientName}.`
      );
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
      throw createHttpError(
        `Revisá cantidades, precio, rendimiento e IVA de ${ingredientName}.`
      );
    }

    if (typeof vatDeductible !== "boolean") {
      throw createHttpError(
        `Indicá si el IVA es deducible para ${ingredientName}.`
      );
    }

    const conversion = UNIT_CONVERSIONS[purchaseUnit];

    if (!conversion || conversion.baseUnit !== baseUnit) {
      throw createHttpError(
        `Las unidades de compra y de cálculo no coinciden para ${ingredientName}.`
      );
    }

    const totalGross = roundMoney(count * price);

    const totalVat = roundMoney(
      vat > 0
        ? totalGross * (vat / (100 + vat))
        : 0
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
      throw createHttpError(
        `No se pudo calcular la cantidad aprovechable de ${ingredientName}.`
      );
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

  return calculatedItems;
}

function calculatePurchaseTotals(items) {
  return {
    totalGross: roundMoney(
      items.reduce((sum, item) => sum + item.totalGross, 0)
    ),
    totalVat: roundMoney(
      items.reduce((sum, item) => sum + item.totalVat, 0)
    ),
    totalNet: roundMoney(
      items.reduce((sum, item) => sum + item.totalNet, 0)
    ),
  };
}

function getPurchaseDate(date) {
  const purchaseDate = date ? new Date(date) : new Date();

  if (Number.isNaN(purchaseDate.getTime())) {
    throw createHttpError("La fecha de compra no es válida.");
  }

  return purchaseDate;
}

async function validateIngredientsExist(
  inventory,
  calculatedItems
) {
  for (const item of calculatedItems) {
    const ingredient = inventory.ingredients.find(
      (entry) => entry.id === item.ingredientId
    );

    if (!ingredient) {
      throw createHttpError(
        `El ingrediente "${item.ingredientName}" no existe en el inventario compartido.`
      );
    }
  }
}

// ======================================================
// RECALCULAR EL COSTE VIGENTE DE LOS INGREDIENTES
// ======================================================

// Busca la compra completada más reciente de cada ingrediente.
// Si una factura contiene varias líneas del mismo ingrediente,
// conserva el comportamiento anterior: prevalece la última línea.
async function recalculateIngredientCosts(
  inventory,
  ingredientIds,
  session
) {
  const ids = [
    ...new Set(
      ingredientIds
        .filter(Boolean)
        .map((id) => String(id))
    ),
  ];

  if (ids.length === 0) return false;

  const purchases = await Purchase.find({
    status: { $ne: "cancelled" },
    "items.ingredientId": { $in: ids },
  })
    .sort({ date: -1, createdAt: -1 })
    .session(session);

  let inventoryChanged = false;

  for (const ingredientId of ids) {
    const ingredient = inventory.ingredients.find(
      (entry) => entry.id === ingredientId
    );

    if (!ingredient) continue;

    let latestPurchase = null;
    let latestItem = null;

    // Las compras ya están ordenadas de más reciente a más antigua.
    for (const purchase of purchases) {
      const matchingItems = purchase.items.filter(
        (item) => item.ingredientId === ingredientId
      );

      if (matchingItems.length > 0) {
        latestPurchase = purchase;
        latestItem = matchingItems[matchingItems.length - 1];
        break;
      }
    }

    if (latestPurchase && latestItem) {
      ingredient.supplier = latestPurchase.supplier || "";
      ingredient.purchasePrice = latestItem.packagePrice;
      ingredient.purchaseVatRate = latestItem.vatRate;
      ingredient.purchaseVatDeductible =
        latestItem.vatDeductible;
      ingredient.purchaseQuantity = latestItem.packageContent;
      ingredient.purchaseUnit = latestItem.purchaseUnit;
      ingredient.baseUnit = latestItem.baseUnit;
      ingredient.yieldPercentage =
        latestItem.yieldPercentage;
      ingredient.costPerBaseUnit =
        latestItem.costPerBaseUnit;
      ingredient.costUpdatedAt = latestPurchase.date;
    } else {
      // No queda ninguna compra registrada para este ingrediente.
      ingredient.supplier = "";
      ingredient.purchasePrice = null;
      ingredient.purchaseVatRate = null;
      ingredient.purchaseVatDeductible = null;
      ingredient.purchaseQuantity = null;
      ingredient.purchaseUnit = null;
      ingredient.baseUnit = null;
      ingredient.yieldPercentage = 100;
      ingredient.costPerBaseUnit = null;
      ingredient.costUpdatedAt = null;
    }

    inventoryChanged = true;
  }

  if (inventoryChanged) {
    inventory.markModified("ingredients");
    await inventory.save({ session });
  }

  return inventoryChanged;
}

async function getSharedInventory(session) {
  const inventory = await Inventory.findOne({
    inventoryKey: INVENTORY_KEY,
    initialized: true,
  }).session(session);

  if (!inventory) {
    throw createHttpError(
      "El inventario compartido todavía no está inicializado.",
      409
    );
  }

  return inventory;
}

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
      throw createHttpError(
        "Falta el identificador de la compra."
      );
    }

    const purchaseDate = getPurchaseDate(date);
    const calculatedItems = calculatePurchaseItems(items);
    const totals = calculatePurchaseTotals(calculatedItems);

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

      const inventory = await getSharedInventory(session);

      await validateIngredientsExist(
        inventory,
        calculatedItems
      );

      const purchase = new Purchase({
        clientPurchaseId: clientPurchaseId.trim(),
        date: purchaseDate,
        supplier: String(supplier || "").trim(),
        invoiceNumber: String(invoiceNumber || "").trim(),
        notes: String(notes || "").trim(),
        items: calculatedItems,
        ...totals,
        deviceId: deviceId ? String(deviceId) : null,
      });

      await purchase.save({ session });

      const affectedIds = calculatedItems.map(
        (item) => item.ingredientId
      );

      const inventoryUpdated =
        await recalculateIngredientCosts(
          inventory,
          affectedIds,
          session
        );

      result = {
        duplicate: false,
        purchase,
        inventoryUpdated,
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
// EDITAR UNA COMPRA
// ======================================================

const updatePurchase = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({
      message: "El identificador de la compra no es válido.",
    });
  }

  const session = await mongoose.startSession();

  try {
    const {
      date,
      supplier = "",
      invoiceNumber = "",
      notes = "",
      items,
    } = req.body;

    const purchaseDate = getPurchaseDate(date);
    const calculatedItems = calculatePurchaseItems(items);
    const totals = calculatePurchaseTotals(calculatedItems);

    let updatedPurchase;
    let inventoryUpdated = false;

    await session.withTransaction(async () => {
      const purchase = await Purchase.findById(
        req.params.id
      ).session(session);

      if (!purchase) {
        throw createHttpError(
          "No se encontró la compra que querés editar.",
          404
        );
      }

      const inventory = await getSharedInventory(session);

      await validateIngredientsExist(
        inventory,
        calculatedItems
      );

      // Afectan al recálculo tanto los ingredientes anteriores
      // como los que se incorporan en la factura editada.
      const affectedIds = [
        ...purchase.items.map((item) => item.ingredientId),
        ...calculatedItems.map((item) => item.ingredientId),
      ];

      purchase.date = purchaseDate;
      purchase.supplier = String(supplier || "").trim();
      purchase.invoiceNumber = String(
        invoiceNumber || ""
      ).trim();
      purchase.notes = String(notes || "").trim();
      purchase.items = calculatedItems;
      purchase.totalGross = totals.totalGross;
      purchase.totalVat = totals.totalVat;
      purchase.totalNet = totals.totalNet;

      await purchase.save({ session });

      inventoryUpdated =
        await recalculateIngredientCosts(
          inventory,
          affectedIds,
          session
        );

      updatedPurchase = purchase;
    });

    return res.status(200).json({
      message: "Compra actualizada correctamente.",
      inventoryUpdated,
      purchase: updatedPurchase,
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    console.error("Error al editar compra:", error);

    return res.status(500).json({
      message: "Error interno al editar la compra.",
    });
  } finally {
    await session.endSession();
  }
};

// ======================================================
// ELIMINAR UNA COMPRA
// ======================================================

const deletePurchase = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({
      message: "El identificador de la compra no es válido.",
    });
  }

  const session = await mongoose.startSession();

  try {
    let deletedPurchase;
    let inventoryUpdated = false;

    await session.withTransaction(async () => {
      const purchase = await Purchase.findById(
        req.params.id
      ).session(session);

      if (!purchase) {
        throw createHttpError(
          "No se encontró la compra que querés eliminar.",
          404
        );
      }

      const inventory = await getSharedInventory(session);

      const affectedIds = purchase.items.map(
        (item) => item.ingredientId
      );

      await Purchase.deleteOne({
        _id: purchase._id,
      }).session(session);

      inventoryUpdated =
        await recalculateIngredientCosts(
          inventory,
          affectedIds,
          session
        );

      deletedPurchase = purchase;
    });

    return res.status(200).json({
      message: "Compra eliminada correctamente.",
      deletedCount: 1,
      inventoryUpdated,
      purchase: deletedPurchase,
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    console.error("Error al eliminar compra:", error);

    return res.status(500).json({
      message: "Error interno al eliminar la compra.",
    });
  } finally {
    await session.endSession();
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
  updatePurchase,
  deletePurchase,
  deleteAllPurchases,
};
