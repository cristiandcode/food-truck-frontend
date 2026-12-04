
import { useEffect, useRef, useState } from 'react'

import CategoryTabs from '../components/pos/CategoryTabs'
import ProductGrid from '../components/pos/ProductGrid'
import OrderPanel from '../components/pos/OrderPanel'
import CheckoutModal from '../components/pos/CheckoutModal'
import SaleSuccessModal from '../components/pos/SaleSuccessModal'

import useCategories from '../hooks/useCategories'
import { useCart } from '../hooks/useCart'
import { syncSale } from '../services/syncService'
import { calculateRecipeCost } from '../services/costService'

const STORAGE_KEY = 'lubinin_sales'
const DEVICE_STORAGE_KEY = 'lubinin_device_id'
const INGREDIENTS_STORAGE_KEY = 'lubinin_inventory_ingredients'
const RECIPES_STORAGE_KEY = 'lubinin_inventory_recipes'
const NOOP = () => {}

// Obtener o crear un identificador permanente para este dispositivo.
function getDeviceId() {
  try {
    let deviceId = localStorage.getItem(DEVICE_STORAGE_KEY)

    if (deviceId) return deviceId

    const randomCode = Math.random()
      .toString(36)
      .substring(2, 10)
      .toUpperCase()

    deviceId = `DISP-${randomCode}`

    localStorage.setItem(DEVICE_STORAGE_KEY, deviceId)

    return deviceId
  } catch (error) {
    console.error(
      'Error al recuperar el identificador del dispositivo:',
      error
    )

    throw new Error('No se pudo identificar este dispositivo.')
  }
}

// Recuperar las ventas guardadas.
function getSavedSales() {
  try {
    const savedSales = localStorage.getItem(STORAGE_KEY)

    if (!savedSales) return []

    const parsedSales = JSON.parse(savedSales)

    return Array.isArray(parsedSales) ? parsedSales : []
  } catch (error) {
    console.error('Error al recuperar las ventas:', error)
    return []
  }
}

// Recuperar datos del almacén de forma segura.
function getInventoryStorage(key, fallback) {
  try {
    const saved = localStorage.getItem(key)

    if (!saved) return fallback

    const parsed = JSON.parse(saved)

    return parsed ?? fallback
  } catch (error) {
    console.error(`Error al recuperar ${key}:`, error)
    return fallback
  }
}

// Redondear importes monetarios a dos decimales.
function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100
}

// Obtener el coste unitario solamente cuando existe un coste válido.
// No convertir null en cero: null significa que todavía no hay coste registrado.
function getValidIngredientCost(ingredient) {
  const rawCost = ingredient.costPerBaseUnit

  if (
    rawCost === null ||
    rawCost === undefined ||
    rawCost === ''
  ) {
    return null
  }

  const cost = Number(rawCost)

  if (!Number.isFinite(cost) || cost < 0) {
    return null
  }

  return cost
}

// Obtener un coste manual válido del producto.
function getValidManualUnitCost(product) {
  const rawCost = product.manualUnitCost

  if (
    rawCost === null ||
    rawCost === undefined ||
    rawCost === ''
  ) {
    return null
  }

  const cost = Number(rawCost)

  if (!Number.isFinite(cost) || cost < 0) {
    return null
  }

  return roundMoney(cost)
}

// Calcular una fotografía individual del coste de un producto.
// Prioridad:
// 1. Coste calculado desde receta.
// 2. Coste manual si no existe receta.
// 3. Coste desconocido si no existe ninguno.
function calculateProductCostSnapshot(
  cartItem,
  recipes,
  ingredients
) {
  const productId = String(cartItem.id)
  const recipe = recipes?.[productId]
  const soldQuantity = Number(cartItem.quantity)
  const calculatedAt = new Date().toISOString()

  if (
    !Number.isFinite(soldQuantity) ||
    soldQuantity <= 0
  ) {
    return {
      version: 1,
      complete: false,
      status: 'incomplete',
      reason: 'invalid_quantity',
      unitCost: null,
      quantity: soldQuantity,
      totalCost: null,
      ingredients: [],
      calculatedAt,
    }
  }

  // Si existe una receta, siempre prevalece el coste de Almacén.
  if (Array.isArray(recipe) && recipe.length > 0) {
    if (!Array.isArray(ingredients)) {
      return {
        version: 1,
        complete: false,
        status: 'incomplete',
        reason: 'invalid_ingredients',
        unitCost: null,
        quantity: soldQuantity,
        totalCost: null,
        ingredients: [],
        calculatedAt,
      }
    }

    const calculation = calculateRecipeCost({
      recipe,
      ingredients,
    })

    const details = Array.isArray(calculation?.details)
      ? calculation.details
      : []

    const complete =
      calculation?.complete === true &&
      Number.isFinite(Number(calculation.totalCost))

    const unitCost = complete
      ? roundMoney(calculation.totalCost)
      : null

    const totalCost = complete
      ? roundMoney(unitCost * soldQuantity)
      : null

    const ingredientSnapshots = details.map((detail) => {
      // calculateRecipeCost devuelve el coste en detail.cost.
      const ingredientUnitCost =
        detail.cost === null ||
        detail.cost === undefined ||
        !Number.isFinite(Number(detail.cost))
          ? null
          : roundMoney(detail.cost)

      const lineIngredientCost =
        ingredientUnitCost !== null
          ? roundMoney(ingredientUnitCost * soldQuantity)
          : null

      return {
        ingredientId: String(detail.ingredientId || ''),
        name: detail.name || 'Ingrediente sin nombre',
        unit: detail.unit || 'unidad',

        // Cantidad de ingrediente necesaria para una unidad.
        quantityPerUnit: Number(detail.quantity) || 0,

        // Cantidad total consumida en esta línea.
        quantity:
          (Number(detail.quantity) || 0) * soldQuantity,

        // Coste por unidad base del ingrediente.
        costPerBaseUnit:
          detail.costPerBaseUnit === null ||
          detail.costPerBaseUnit === undefined
            ? null
            : Number(detail.costPerBaseUnit),

        // Coste del ingrediente para una unidad del producto.
        unitCost: ingredientUnitCost,

        // Coste del ingrediente para todas las unidades vendidas.
        totalCost: lineIngredientCost,

        costAvailable: detail.status === 'calculated',
        status: detail.status || 'unknown',
        costUpdatedAt: detail.costUpdatedAt || null,
      }
    })

    return {
      version: 1,
      complete,
      status: complete ? 'complete' : 'incomplete',
      reason: complete ? null : 'incomplete_recipe',
      source: 'recipe',
      unitCost,
      quantity: soldQuantity,
      totalCost,
      ingredients: ingredientSnapshots,
      calculatedAt,
    }
  }

  // Si no existe receta, utilizar el coste manual del producto.
  const manualUnitCost = getValidManualUnitCost(cartItem)

  if (manualUnitCost !== null) {
    return {
      version: 1,
      complete: true,
      status: 'complete',
      reason: null,
      source: 'manual',
      unitCost: manualUnitCost,
      quantity: soldQuantity,
      totalCost: roundMoney(manualUnitCost * soldQuantity),
      ingredients: [],
      calculatedAt,
    }
  }

  // Sin receta ni coste manual: mantener el coste como desconocido.
  return {
    version: 1,
    complete: false,
    status: 'incomplete',
    reason: 'missing_cost',
    source: null,
    unitCost: null,
    quantity: soldQuantity,
    totalCost: null,
    ingredients: [],
    calculatedAt,
  }
}

// Calcular una fotografía del consumo y del coste de ingredientes de la venta.
// Esta función se mantiene para conservar el funcionamiento de Almacén.
function calculateInventoryConsumption(cartItems) {
  const recipes = getInventoryStorage(RECIPES_STORAGE_KEY, {})
  const ingredients = getInventoryStorage(
    INGREDIENTS_STORAGE_KEY,
    []
  )

  if (
    !recipes ||
    typeof recipes !== 'object' ||
    !Array.isArray(ingredients)
  ) {
    return []
  }

  const ingredientMap = new Map(
    ingredients.map((ingredient) => [
      String(ingredient.id),
      ingredient,
    ])
  )

  const consumptionMap = new Map()

  cartItems.forEach((cartItem) => {
    const productId = String(cartItem.id)
    const recipe = recipes[productId]

    if (!Array.isArray(recipe)) return

    const soldQuantity = Number(cartItem.quantity)

    if (!Number.isFinite(soldQuantity) || soldQuantity <= 0) {
      return
    }

    recipe.forEach((recipeItem) => {
      const ingredientId = String(recipeItem.ingredientId)
      const ingredient = ingredientMap.get(ingredientId)
      const recipeQuantity = Number(recipeItem.quantity)

      if (
        !ingredient ||
        !Number.isFinite(recipeQuantity) ||
        recipeQuantity <= 0
      ) {
        return
      }

      const consumedQuantity = recipeQuantity * soldQuantity
      const existing = consumptionMap.get(ingredientId)

      if (existing) {
        existing.quantity += consumedQuantity
      } else {
        const costPerBaseUnit =
          getValidIngredientCost(ingredient)

        consumptionMap.set(ingredientId, {
          ingredientId,
          name: ingredient.name,
          unit: ingredient.unit || 'unidad',
          quantity: consumedQuantity,
          costPerBaseUnit,
          costUpdatedAt: costPerBaseUnit !== null
            ? ingredient.costUpdatedAt || null
            : null,
        })
      }
    })
  })

  // Calcular el coste después de agrupar las cantidades.
  return Array.from(consumptionMap.values()).map((item) => {
    const costAvailable = item.costPerBaseUnit !== null

    const totalCost = costAvailable
      ? roundMoney(
          item.quantity * item.costPerBaseUnit
        )
      : null

    return {
      ingredientId: item.ingredientId,
      name: item.name,
      unit: item.unit,
      quantity: item.quantity,
      costPerBaseUnit: item.costPerBaseUnit,
      totalCost,
      costAvailable,
      costUpdatedAt: item.costUpdatedAt,
    }
  })
}

// Guardar en la venta los datos necesarios del producto
// y su fotografía histórica de costes.
function toSaleItem(item, isSeniorCustomer, costSnapshot) {
  const priceCents = Math.round(Number(item.price) * 100)
  const lineSubtotalCents = priceCents * item.quantity

  const seniorDiscountEligible =
    item.seniorDiscountEligible === true

  const discountCents =
    isSeniorCustomer && seniorDiscountEligible
      ? Math.round(lineSubtotalCents * 0.05)
      : 0

  const lineTotalCents =
    lineSubtotalCents - discountCents

  return {
    id: String(item.id),
    clientProductId: item.clientProductId || `lubinin-${item.id}`,
    name: item.name,
    price: priceCents / 100,
    category: item.category,
    emoji: item.emoji,
    quantity: item.quantity,

    seniorDiscountEligible,

    lineSubtotal: lineSubtotalCents / 100,
    discountAmount: discountCents / 100,
    lineTotal: lineTotalCents / 100,

    // Fotografía histórica del coste de este producto.
    costSnapshot,
  }
}

function POS({ products, onUpdateSafetyChange = NOOP }) {
  const { categories: savedCategories } = useCategories()

  const categories = [
    { id: 'all', name: 'Todos', icon: '🍽️' },
    ...savedCategories.filter(
      (category) => category.id !== 'all'
    ),
  ]

  const [activeCategory, setActiveCategory] = useState('all')
  const [showCheckout, setShowCheckout] = useState(false)
  const [completedSale, setCompletedSale] = useState(null)
  const [storageError, setStorageError] = useState('')

  const isProcessing = useRef(false)

  const {
    cart,
    addToCart,
    updateQuantity,
    clearCart,
    totalItems,
    total,
  } = useCart()

  // Informar a App.jsx cuándo es seguro actualizar la PWA.
  useEffect(() => {
    const isSafeToUpdate =
      cart.length === 0 &&
      !showCheckout &&
      !completedSale &&
      !isProcessing.current

    onUpdateSafetyChange(isSafeToUpdate)

    return () => {
      onUpdateSafetyChange(false)
    }
  }, [
    cart.length,
    showCheckout,
    completedSale,
    onUpdateSafetyChange,
  ])

  // Mostrar solamente productos activos.
  const activeProducts = products.filter(
    (product) => product.active !== false
  )

  // Filtrar productos por categoría.
  const filteredProducts = activeProducts.filter(
    (product) =>
      activeCategory === 'all' ||
      product.category === activeCategory
  )

  // Abrir pantalla de cobro.
  const handleCheckout = () => {
    if (cart.length === 0) return

    setStorageError('')
    setShowCheckout(true)
  }

  // Confirmar y guardar la venta.
  const handleConfirmPayment = (
    paymentMethod,
    paymentDetails,
    isSeniorCustomer
  ) => {
    if (isProcessing.current || cart.length === 0) return

    isProcessing.current = true
    setStorageError('')

    try {
      const currentSales = getSavedSales()
      const deviceId = getDeviceId()

      const nextSaleNumber =
        currentSales.reduce(
          (highest, sale) =>
            Math.max(highest, Number(sale.saleNumber) || 0),
          0
        ) + 1

      // Recuperar una sola vez recetas e ingredientes.
      const recipes = getInventoryStorage(
        RECIPES_STORAGE_KEY,
        {}
      )

      const ingredients = getInventoryStorage(
        INGREDIENTS_STORAGE_KEY,
        []
      )

      // Crear una fotografía individual del coste de cada producto.
      const saleItems = cart.map((item) => {
        const product = products.find(
          (savedProduct) =>
            String(savedProduct.id) === String(item.id)
        )

        // Combinar el producto del catálogo con los datos del carrito.
        // Así se conserva manualUnitCost aunque useCart no lo copie.
        const productForCost = {
          ...(product || {}),
          ...item,
          manualUnitCost:
            product?.manualUnitCost ??
            item.manualUnitCost ??
            null,
        }

        const costSnapshot = calculateProductCostSnapshot(
          productForCost,
          recipes,
          ingredients
        )

        return toSaleItem(
          {
            ...item,
            manualUnitCost: productForCost.manualUnitCost,
          },
          isSeniorCustomer,
          costSnapshot
        )
      })

      // Mantener el consumo agregado que utiliza Almacén.
      const inventoryConsumption =
        calculateInventoryConsumption(cart)

      const subtotalCents = saleItems.reduce(
        (sum, item) =>
          sum + Math.round(item.lineSubtotal * 100),
        0
      )

      const discountCents = saleItems.reduce(
        (sum, item) =>
          sum + Math.round(item.discountAmount * 100),
        0
      )

      const totalCents = subtotalCents - discountCents

      const sale = {
        id: `${Date.now()}-${nextSaleNumber}`,
        saleNumber: nextSaleNumber,
        deviceId,
        syncStatus: 'pending',
        date: new Date().toISOString(),

        items: saleItems,

        // Fotografía histórica del consumo y sus costes.
        inventoryConsumption,

        subtotal: subtotalCents / 100,
        isSeniorCustomer,
        discountRate: isSeniorCustomer ? 5 : 0,
        discountAmount: discountCents / 100,
        total: totalCents / 100,

        paymentMethod,

        paymentDetails: {
          received: Number(paymentDetails.received.toFixed(2)),
          change: Number(paymentDetails.change.toFixed(2)),
        },
      }

      const updatedSales = [sale, ...currentSales]

      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(updatedSales)
      )

      const verification = localStorage.getItem(STORAGE_KEY)

      if (!verification) {
        throw new Error('No se pudo verificar el almacenamiento.')
      }

      const verifiedSales = JSON.parse(verification)

      if (
        !Array.isArray(verifiedSales) ||
        !verifiedSales.some(
          (savedSale) => savedSale.id === sale.id
        )
      ) {
        throw new Error('La venta no aparece en el almacenamiento.')
      }

      setCompletedSale(sale)

      clearCart()
      setShowCheckout(false)

      console.log('Venta guardada correctamente:', sale)
      console.log(
        'Consumo y costes de ingredientes:',
        inventoryConsumption
      )
      console.log(
        'Costes individuales de productos:',
        saleItems.map((item) => ({
          product: item.name,
          costSnapshot: item.costSnapshot,
        }))
      )
      console.log('Identificador del dispositivo:', deviceId)
      console.log('Total de ventas guardadas:', updatedSales.length)

      // Intentar sincronizar después de guardar localmente.
      // Si falla, la venta permanece pendiente en el navegador.
      syncSale(sale)
        .then((result) => {
          console.log('Resultado de sincronización:', result)
        })
        .catch((error) => {
          console.error('Error inesperado al sincronizar:', error)
        })

    } catch (error) {
      console.error('Error al guardar la venta:', error)

      setStorageError(
        'No se pudo guardar la venta. El pedido sigue intacto. Revisá el almacenamiento del navegador e intentá nuevamente.'
      )

    } finally {
      isProcessing.current = false
    }
  }

  // Volver al TPV después de una venta.
  const handleNewSale = () => {
    setCompletedSale(null)
    setStorageError('')
  }

  return (
    <div className="min-h-[calc(100vh-80px)]">
      <main className="grid min-h-[calc(100vh-80px)] min-w-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_390px]">
        <section className="min-w-0 p-5 lg:p-8">
          <div className="mb-7">
            <h2 className="text-2xl font-bold">
              Punto de venta
            </h2>

            <p className="mt-1 text-sm text-[#89877e]">
              Seleccioná los productos para agregar al pedido.
            </p>
          </div>

          <CategoryTabs
            categories={categories}
            activeCategory={activeCategory}
            onChange={setActiveCategory}
          />

          <ProductGrid
            products={filteredProducts}
            onAdd={addToCart}
            cart={cart}
          />
        </section>

        <OrderPanel
          cart={cart}
          total={total}
          totalItems={totalItems}
          onUpdateQuantity={updateQuantity}
          onClear={clearCart}
          onCheckout={handleCheckout}
        />
      </main>

      {/* Ventana de cobro */}
      {showCheckout && (
        <CheckoutModal
          cart={cart}
          total={total}
          onClose={() => setShowCheckout(false)}
          onConfirm={handleConfirmPayment}
        />
      )}

      {/* Confirmación de venta */}
      {completedSale && (
        <SaleSuccessModal
          sale={completedSale}
          onNewSale={handleNewSale}
        />
      )}

      {/* Error al guardar */}
      {storageError && (
        <div className="fixed bottom-5 left-1/2 z-[200] w-[calc(100%-32px)] max-w-lg -translate-x-1/2 rounded-xl bg-red-100 p-4 text-center text-sm font-semibold text-red-800 shadow-lg">
          {storageError}
        </div>
      )}
    </div>
  )
}

export default POS
