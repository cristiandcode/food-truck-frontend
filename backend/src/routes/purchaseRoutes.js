
const express = require("express");

const {
  createPurchase,
  getPurchases,
  updatePurchase,
  deletePurchase,
  deleteAllPurchases,
} = require("../controllers/purchaseController");

const router = express.Router();

router.get("/", getPurchases);
router.post("/", createPurchase);

// Editar una factura concreta.
router.put("/:id", updatePurchase);

// Eliminar una factura concreta.
router.delete("/:id", deletePurchase);

// Eliminar todo el historial.
router.delete("/", deleteAllPurchases);

module.exports = router;
