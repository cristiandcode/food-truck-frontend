const express = require("express");

const {
  createPurchase,
  getPurchases,
  deleteAllPurchases,
} = require("../controllers/purchaseController");

const router = express.Router();

router.get("/", getPurchases);
router.post("/", createPurchase);
router.delete("/", deleteAllPurchases);

module.exports = router;