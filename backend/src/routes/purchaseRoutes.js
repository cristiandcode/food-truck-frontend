
const express = require("express");

const {
  createPurchase,
  getPurchases,
} = require("../controllers/purchaseController");

const router = express.Router();

router.get("/", getPurchases);
router.post("/", createPurchase);

module.exports = router;
