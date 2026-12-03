
import { useEffect, useRef, useState } from 'react'

import CategoryTabs from '../components/pos/CategoryTabs'
import ProductGrid from '../components/pos/ProductGrid'
import OrderPanel from '../components/pos/OrderPanel'
import CheckoutModal from '../components/pos/CheckoutModal'
import SaleSuccessModal from '../components/pos/SaleSuccessModal'

import useCategories from '../hooks/useCategories'
import { useCart } from '../hooks/useCart'
import { syncSale } from '../services/syncService'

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

// Calcular una fotografía del consumo de ingredientes de la venta.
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

      // Se permiten cantidades decimales positivas.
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
        consumptionMap.set(ingredientId, {
          ingredientId,
          name: ingredient.name,
          unit: ingredient.unit || 'unidad',
          quantity: consumedQuantity,
        })
      }
    })
  })

  return Array.from(consumptionMap.values())
}

// Guardar en la venta solo los datos necesarios del producto.
function toSaleItem(item, isSeniorCustomer) {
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
  }
}

function POS({ products, onUpdateSafetyChange = NOOP }) {
  const { categories: savedCategories } = useCategories()

  // La categoría "Todos" se mantiene fija.
  // Las demás se cargan dinámicamente.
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
      // Recuperar las ventas actuales del almacenamiento.
      const currentSales = getSavedSales()

      // Recuperar o crear el identificador del dispositivo.
      const deviceId = getDeviceId()

      // Calcular el siguiente número de venta.
      const nextSaleNumber =
        currentSales.reduce(
          (highest, sale) =>
            Math.max(highest, Number(sale.saleNumber) || 0),
          0
        ) + 1

      // Crear los productos con sus importes calculados.
      const saleItems = cart.map((item) =>
        toSaleItem(item, isSeniorCustomer)
      )

      // Calcular el consumo de ingredientes según las recetas actuales.
      const inventoryConsumption =
        calculateInventoryConsumption(cart)

      // Calcular subtotal y descuento en céntimos.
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

      // Crear el registro de venta.
      const sale = {
        id: `${Date.now()}-${nextSaleNumber}`,
        saleNumber: nextSaleNumber,
        deviceId,
        syncStatus: 'pending',
        date: new Date().toISOString(),

        items: saleItems,

        // Fotografía del consumo en el momento de la venta.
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

      // Añadir la nueva venta al historial.
      const updatedSales = [sale, ...currentSales]

      // Guardar en localStorage.
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(updatedSales)
      )

      // Verificar que se haya guardado correctamente.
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

      // Actualizar la aplicación después de guardar correctamente.
      setCompletedSale(sale)

      clearCart()
      setShowCheckout(false)

      console.log('Venta guardada correctamente:', sale)
      console.log('Consumo de ingredientes:', inventoryConsumption)
      console.log('Identificador del dispositivo:', deviceId)
      console.log('Total de ventas guardadas:', updatedSales.length)

      // Intentar sincronizar después de guardar la venta localmente.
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
