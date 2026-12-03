
const UNIT_CONVERSIONS = {
  kg: { baseUnit: 'g', factor: 1000 },
  g: { baseUnit: 'g', factor: 1 },
  l: { baseUnit: 'ml', factor: 1000 },
  ml: { baseUnit: 'ml', factor: 1 },
  unidad: { baseUnit: 'unidad', factor: 1 },
}

// Convierte una cantidad de compra a su unidad base.
export function convertToBaseUnit(quantity, unit) {
  const numericQuantity = Number(quantity)
  const conversion = UNIT_CONVERSIONS[unit]

  if (
    !Number.isFinite(numericQuantity) ||
    numericQuantity <= 0 ||
    !conversion
  ) {
    throw new Error('La cantidad o unidad de compra no es válida.')
  }

  return {
    quantity: numericQuantity * conversion.factor,
    baseUnit: conversion.baseUnit,
  }
}

// Calcula el coste efectivo de una compra.
// Si el IVA es deducible, utiliza el importe sin IVA.
// Si no es deducible, utiliza el importe con IVA.
export function calculateEffectivePurchaseCost({
  packagesCount,
  packagePrice,
  vatRate = 0,
  vatDeductible = false,
}) {
  const packages = Number(packagesCount)
  const price = Number(packagePrice)
  const vat = Number(vatRate)

  if (
    !Number.isFinite(packages) ||
    packages <= 0 ||
    !Number.isFinite(price) ||
    price < 0 ||
    !Number.isFinite(vat) ||
    vat < 0 ||
    vat > 100
  ) {
    throw new Error('Los datos económicos de la compra no son válidos.')
  }

  const totalGross = packages * price
  const totalNet = totalGross / (1 + vat / 100)
  const totalVat = totalGross - totalNet

  return {
    totalGross: roundMoney(totalGross),
    totalNet: roundMoney(totalNet),
    totalVat: roundMoney(totalVat),
    effectiveCost: roundMoney(
      vatDeductible ? totalNet : totalGross
    ),
  }
}

// Calcula el rendimiento real de una compra y su coste por unidad base.
export function calculatePurchaseUnitCost({
  packagesCount,
  packageContent,
  purchaseUnit,
  packagePrice,
  vatRate = 0,
  vatDeductible = false,
  yieldPercentage = 100,
}) {
  const packages = Number(packagesCount)
  const content = Number(packageContent)
  const yieldValue = Number(yieldPercentage)

  if (
    !Number.isFinite(yieldValue) ||
    yieldValue <= 0 ||
    yieldValue > 100
  ) {
    throw new Error('El rendimiento debe estar entre 0 y 100 %.')
  }

  const converted = convertToBaseUnit(
    content,
    purchaseUnit
  )

  const purchaseCost = calculateEffectivePurchaseCost({
    packagesCount: packages,
    packagePrice,
    vatRate,
    vatDeductible,
  })

  const usableBaseQuantity =
    packages *
    converted.quantity *
    (yieldValue / 100)

  if (
    !Number.isFinite(usableBaseQuantity) ||
    usableBaseQuantity <= 0
  ) {
    throw new Error('La cantidad aprovechable no es válida.')
  }

  const costPerBaseUnit =
    purchaseCost.effectiveCost / usableBaseQuantity

  return {
    ...purchaseCost,
    purchaseUnit,
    baseUnit: converted.baseUnit,
    packagesCount: packages,
    packageContent: content,
    yieldPercentage: yieldValue,
    usableBaseQuantity: roundQuantity(usableBaseQuantity),
    costPerBaseUnit: roundCost(costPerBaseUnit),
  }
}

// Calcula el coste de una cantidad utilizada en una receta.
export function calculateIngredientCost({
  quantity,
  unit,
  costPerBaseUnit,
  baseUnit,
}) {
  const numericQuantity = Number(quantity)
  const numericCost = Number(costPerBaseUnit)

  if (
    !Number.isFinite(numericQuantity) ||
    numericQuantity <= 0 ||
    !Number.isFinite(numericCost) ||
    numericCost < 0 ||
    !UNIT_CONVERSIONS[unit]
  ) {
    throw new Error('No se puede calcular el coste del ingrediente.')
  }

  const conversion = UNIT_CONVERSIONS[unit]

  if (conversion.baseUnit !== baseUnit) {
    throw new Error(
      'La unidad de la receta no coincide con la unidad base del ingrediente.'
    )
  }

  const cost = numericQuantity * numericCost

  return {
    quantity: numericQuantity,
    unit,
    baseUnit,
    cost: roundMoney(cost),
  }
}

// Calcula el coste total de una receta.
export function calculateRecipeCost({
  recipe = [],
  ingredients = [],
}) {
  if (!Array.isArray(recipe) || !Array.isArray(ingredients)) {
    throw new Error('La receta o los ingredientes no son válidos.')
  }

  const details = recipe.map((recipeItem) => {
    const ingredient = ingredients.find(
      (item) => String(item.id) === String(recipeItem.ingredientId)
    )

    if (!ingredient) {
      return {
        ingredientId: recipeItem.ingredientId,
        name: 'Ingrediente no encontrado',
        quantity: Number(recipeItem.quantity) || 0,
        cost: null,
        status: 'missing_ingredient',
      }
    }

    if (
      ingredient.costPerBaseUnit === null ||
      ingredient.costPerBaseUnit === undefined ||
      !ingredient.baseUnit
    ) {
      return {
        ingredientId: ingredient.id,
        name: ingredient.name,
        quantity: Number(recipeItem.quantity) || 0,
        unit: ingredient.unit || 'unidad',
        cost: null,
        status: 'missing_cost',
      }
    }

    try {
      const result = calculateIngredientCost({
        quantity: recipeItem.quantity,
        unit: ingredient.unit || 'unidad',
        costPerBaseUnit: ingredient.costPerBaseUnit,
        baseUnit: ingredient.baseUnit,
      })

      return {
        ingredientId: ingredient.id,
        name: ingredient.name,
        ...result,
        status: 'calculated',
      }
    } catch {
      return {
        ingredientId: ingredient.id,
        name: ingredient.name,
        quantity: Number(recipeItem.quantity) || 0,
        unit: ingredient.unit || 'unidad',
        cost: null,
        status: 'invalid_unit',
      }
    }
  })

  const complete = details.every(
    (item) => item.status === 'calculated'
  )

  const totalCost = complete
    ? roundMoney(
        details.reduce((sum, item) => sum + item.cost, 0)
      )
    : null

  return {
    complete,
    totalCost,
    details,
  }
}

function roundMoney(value) {
  return Number(value.toFixed(2))
}

function roundCost(value) {
  return Number(value.toFixed(8))
}

function roundQuantity(value) {
  return Number(value.toFixed(8))
}
