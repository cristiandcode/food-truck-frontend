
import { authenticatedFetch } from './authService'
import { getRemoteInventory } from './inventoryService'

const API_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:5000'

const PURCHASES_STORAGE_KEY = 'lubinin_purchases'
const INVENTORY_INGREDIENTS_KEY = 'lubinin_inventory_ingredients'
const PENDING_INVENTORY_KEY = 'lubinin_inventory_pending_sync'

// Campos administrados por el registro de compras.
const PURCHASE_COST_FIELDS = [
  'supplier',
  'purchasePrice',
  'purchaseVatRate',
  'purchaseVatDeductible',
  'purchaseQuantity',
  'purchaseUnit',
  'baseUnit',
  'yieldPercentage',
  'costPerBaseUnit',
  'costUpdatedAt',
]

// Evita dos sincronizaciones simultáneas en la misma pestaña.
let syncInProgress = false

function isBrowser() {
  return (
    typeof window !== 'undefined' &&
    typeof window.localStorage !== 'undefined'
  )
}

function readLocalPurchases() {
  if (!isBrowser()) return []

  try {
    const saved = localStorage.getItem(PURCHASES_STORAGE_KEY)
    const parsed = saved ? JSON.parse(saved) : []

    return Array.isArray(parsed) ? parsed : []
  } catch (error) {
    console.error('Error leyendo las compras locales:', error)
    return []
  }
}

function saveLocalPurchases(purchases) {
  if (!isBrowser()) {
    throw new Error('No se puede guardar la compra en este dispositivo.')
  }

  localStorage.setItem(
    PURCHASES_STORAGE_KEY,
    JSON.stringify(purchases)
  )
}

function roundMoney(value) {
  return Number(value.toFixed(2))
}

function calculateLocalTotals(purchase) {
  const items = (purchase.items || []).map((item) => {
    const packagesCount = Number(item.packagesCount) || 0
    const packagePrice = Number(item.packagePrice) || 0
    const vatRate = Number(item.vatRate) || 0

    const totalGross = packagesCount * packagePrice
    const totalVat =
      vatRate > 0
        ? totalGross * vatRate / (100 + vatRate)
        : 0

    const totalNet = totalGross - totalVat
    const effectiveCost = item.vatDeductible
      ? totalNet
      : totalGross

    const conversionFactor =
      item.purchaseUnit === 'kg' || item.purchaseUnit === 'l'
        ? 1000
        : 1

    const usableBaseQuantity =
      packagesCount *
      (Number(item.packageContent) || 0) *
      conversionFactor *
      ((Number(item.yieldPercentage) || 0) / 100)

    const costPerBaseUnit =
      usableBaseQuantity > 0
        ? effectiveCost / usableBaseQuantity
        : 0

    return {
      ...item,
      totalGross: roundMoney(totalGross),
      totalVat: roundMoney(totalVat),
      totalNet: roundMoney(totalNet),
      effectiveCost: roundMoney(effectiveCost),
      usableBaseQuantity,
      costPerBaseUnit: Number(costPerBaseUnit.toFixed(8)),
    }
  })

  return {
    items,
    totalGross: roundMoney(
      items.reduce((sum, item) => sum + item.totalGross, 0)
    ),
    totalVat: roundMoney(
      items.reduce((sum, item) => sum + item.totalVat, 0)
    ),
    totalNet: roundMoney(
      items.reduce((sum, item) => sum + item.totalNet, 0)
    ),
    effectiveCost: roundMoney(
      items.reduce((sum, item) => sum + item.effectiveCost, 0)
    ),
  }
}

// Convertir la respuesta del servidor a JSON de forma segura.
async function readJsonResponse(response, operation) {
  const contentType = response.headers.get('content-type') || ''
  const responseText = await response.text()

  let data

  if (contentType.includes('application/json')) {
    try {
      data = JSON.parse(responseText)
    } catch {
      throw new Error(
        `El servidor devolvió una respuesta JSON inválida al ${operation}.`
      )
    }
  } else {
    throw new Error(
      `El servidor no devolvió JSON al ${operation}. ` +
      `Estado HTTP: ${response.status}. ` +
      `URL: ${response.url}. ` +
      'Comprueba que la dirección de la API y la ruta del backend sean correctas.'
    )
  }

  if (!response.ok) {
    const error = new Error(
      data.message || `No se pudo completar la operación: ${operation}.`
    )

    error.status = response.status
    throw error
  }

  return data
}

// Actualizar exclusivamente los datos de compra y coste
// de los ingredientes existentes, sin reemplazar el inventario.
function mergeIngredientCosts(localIngredients, remoteIngredients) {
  if (
    !Array.isArray(localIngredients) ||
    !Array.isArray(remoteIngredients)
  ) {
    return localIngredients
  }

  const remoteMap = new Map(
    remoteIngredients
      .filter((ingredient) => ingredient?.id !== undefined)
      .map((ingredient) => [
        String(ingredient.id),
        ingredient,
      ])
  )

  return localIngredients.map((localIngredient) => {
    const remoteIngredient = remoteMap.get(
      String(localIngredient.id)
    )

    if (!remoteIngredient) return localIngredient

    const updatedIngredient = {
      ...localIngredient,
    }

    PURCHASE_COST_FIELDS.forEach((field) => {
      if (
        Object.prototype.hasOwnProperty.call(
          remoteIngredient,
          field
        )
      ) {
        updatedIngredient[field] = remoteIngredient[field]
      }
    })

    return updatedIngredient
  })
}

// Refrescar los costes locales después de registrar, editar o eliminar
// una compra. No modifica recetas ni su revisión de sincronización.
async function refreshLocalInventoryCosts() {
  if (!isBrowser()) return false

  try {
    const remoteInventory = await getRemoteInventory()

    const remoteIngredients = Array.isArray(
      remoteInventory?.ingredients
    )
      ? remoteInventory.ingredients
      : null

    if (!remoteIngredients) {
      console.warn(
        'El servidor no devolvió una lista válida de ingredientes.'
      )
      return false
    }

    const savedLocal = localStorage.getItem(
      INVENTORY_INGREDIENTS_KEY
    )

    if (savedLocal) {
      try {
        const parsedLocal = JSON.parse(savedLocal)

        if (Array.isArray(parsedLocal)) {
          const mergedIngredients = mergeIngredientCosts(
            parsedLocal,
            remoteIngredients
          )

          localStorage.setItem(
            INVENTORY_INGREDIENTS_KEY,
            JSON.stringify(mergedIngredients)
          )
        } else if (
          parsedLocal &&
          Array.isArray(parsedLocal.ingredients)
        ) {
          const mergedIngredients = mergeIngredientCosts(
            parsedLocal.ingredients,
            remoteIngredients
          )

          localStorage.setItem(
            INVENTORY_INGREDIENTS_KEY,
            JSON.stringify({
              ...parsedLocal,
              ingredients: mergedIngredients,
            })
          )
        }
      } catch (error) {
        console.error(
          'Error actualizando los costes locales:',
          error
        )
      }
    }

    const savedPending = localStorage.getItem(
      PENDING_INVENTORY_KEY
    )

    if (savedPending) {
      try {
        const pending = JSON.parse(savedPending)

        if (
          pending &&
          Array.isArray(pending.ingredients)
        ) {
          pending.ingredients = mergeIngredientCosts(
            pending.ingredients,
            remoteIngredients
          )

          localStorage.setItem(
            PENDING_INVENTORY_KEY,
            JSON.stringify(pending)
          )
        }
      } catch (error) {
        console.error(
          'Error actualizando los costes del inventario pendiente:',
          error
        )
      }
    }

    window.dispatchEvent(
      new Event('lubinin:inventory-costs-updated')
    )

    console.log(
      'Costes de ingredientes actualizados desde MongoDB.'
    )

    return true
  } catch (error) {
    console.warn(
      'La compra se guardó, pero no se pudieron actualizar los costes locales:',
      error.message
    )

    return false
  }
}

function isOnline() {
  return (
    typeof navigator === 'undefined' ||
    navigator.onLine
  )
}

function isPurchaseSynced(purchase) {
  return (
    purchase?.localSyncStatus === 'synced' ||
    Boolean(
      purchase?._id &&
      purchase?._id !== purchase?.clientPurchaseId
    )
  )
}

function getMongoPurchaseId(purchase) {
  if (!isPurchaseSynced(purchase)) return null

  return purchase?._id || null
}

function ensureNoSyncInProgress() {
  if (syncInProgress) {
    throw new Error(
      'Hay una sincronización de compras en curso. Esperá unos segundos e intentá nuevamente.'
    )
  }
}

// Envía una compra nueva a MongoDB.
async function sendPurchaseToServer(purchase) {
  const response = await authenticatedFetch(
    `${API_URL}/api/purchases`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        clientPurchaseId: purchase.clientPurchaseId,
        date: purchase.date,
        supplier: purchase.supplier,
        invoiceNumber: purchase.invoiceNumber,
        notes: purchase.notes,
        deviceId: purchase.deviceId,
        items: purchase.items,
      }),
    }
  )

  return await readJsonResponse(
    response,
    'sincronizar la compra'
  )
}

// Registrar localmente una compra antes de intentar sincronizarla.
export async function createRemotePurchase(purchase) {
  if (!purchase?.clientPurchaseId) {
    throw new Error('La compra no tiene un identificador válido.')
  }

  const localPurchases = readLocalPurchases()

  const existing = localPurchases.find(
    (item) =>
      item.clientPurchaseId === purchase.clientPurchaseId
  )

  if (existing) {
    return existing
  }

  const totals = calculateLocalTotals(purchase)

  const localPurchase = {
    ...purchase,
    ...totals,
    _id: purchase.clientPurchaseId,
    localSyncStatus: 'pending',
    localCreatedAt: new Date().toISOString(),
  }

  saveLocalPurchases([
    localPurchase,
    ...localPurchases,
  ])

  await syncPendingPurchases()

  const updatedPurchases = readLocalPurchases()

  return (
    updatedPurchases.find(
      (item) =>
        item.clientPurchaseId === purchase.clientPurchaseId
    ) || localPurchase
  )
}

// ======================================================
// EDITAR UNA COMPRA
// ======================================================

export async function updateRemotePurchase(purchase, changes) {
  if (!purchase?.clientPurchaseId) {
    throw new Error(
      'No se puede editar una compra sin identificador.'
    )
  }

  ensureNoSyncInProgress()

  const localPurchases = readLocalPurchases()

  const localIndex = localPurchases.findIndex(
    (item) =>
      item.clientPurchaseId === purchase.clientPurchaseId
  )

  if (localIndex === -1) {
    throw new Error(
      'No se encontró la compra en el historial de este dispositivo.'
    )
  }

  const updatedData = {
    ...localPurchases[localIndex],
    ...changes,
  }

  const totals = calculateLocalTotals(updatedData)

  const updatedLocalPurchase = {
    ...updatedData,
    ...totals,
  }

  // Si todavía no llegó a MongoDB, basta con actualizar
  // el registro local. Se enviará con los datos corregidos.
  if (!isPurchaseSynced(localPurchases[localIndex])) {
    localPurchases[localIndex] = {
      ...updatedLocalPurchase,
      localSyncStatus: 'pending',
    }

    saveLocalPurchases(localPurchases)

    return localPurchases[localIndex]
  }

  if (!isOnline()) {
    throw new Error(
      'Necesitás conexión a Internet para editar una compra ya sincronizada.'
    )
  }

  const mongoId = getMongoPurchaseId(
    localPurchases[localIndex]
  )

  if (!mongoId) {
    throw new Error(
      'No se pudo identificar la compra en MongoDB.'
    )
  }

  const response = await authenticatedFetch(
    `${API_URL}/api/purchases/${encodeURIComponent(mongoId)}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        date: updatedData.date,
        supplier: updatedData.supplier,
        invoiceNumber: updatedData.invoiceNumber,
        notes: updatedData.notes,
        items: updatedData.items,
      }),
    }
  )

  const data = await readJsonResponse(
    response,
    'editar la compra'
  )

  const serverPurchase = data.purchase

  if (!serverPurchase?._id) {
    throw new Error(
      'El servidor no devolvió la compra actualizada.'
    )
  }

  const finalPurchase = {
    ...updatedLocalPurchase,
    ...serverPurchase,
    clientPurchaseId: updatedData.clientPurchaseId,
    localSyncStatus: 'synced',
    syncedAt: new Date().toISOString(),
  }

  const latestPurchases = readLocalPurchases()
  const latestIndex = latestPurchases.findIndex(
    (item) =>
      item.clientPurchaseId === updatedData.clientPurchaseId
  )

  if (latestIndex !== -1) {
    latestPurchases[latestIndex] = finalPurchase
  } else {
    latestPurchases.unshift(finalPurchase)
  }

  saveLocalPurchases(latestPurchases)

  await refreshLocalInventoryCosts()

  return finalPurchase
}

// ======================================================
// ELIMINAR UNA COMPRA
// ======================================================

export async function deleteRemotePurchase(purchase) {
  if (!purchase?.clientPurchaseId) {
    throw new Error(
      'No se puede eliminar una compra sin identificador.'
    )
  }

  ensureNoSyncInProgress()

  const localPurchases = readLocalPurchases()

  const localIndex = localPurchases.findIndex(
    (item) =>
      item.clientPurchaseId === purchase.clientPurchaseId
  )

  if (localIndex === -1) {
    throw new Error(
      'No se encontró la compra en el historial de este dispositivo.'
    )
  }

  const localPurchase = localPurchases[localIndex]

  // Una compra pendiente nunca se ha registrado en MongoDB.
  // Se elimina solamente del dispositivo.
  if (!isPurchaseSynced(localPurchase)) {
    const remainingPurchases = localPurchases.filter(
      (item) =>
        item.clientPurchaseId !== localPurchase.clientPurchaseId
    )

    saveLocalPurchases(remainingPurchases)

    return {
      deletedCount: 1,
      localOnly: true,
      message: 'Compra pendiente eliminada del dispositivo.',
    }
  }

  if (!isOnline()) {
    throw new Error(
      'Necesitás conexión a Internet para eliminar una compra ya sincronizada.'
    )
  }

  const mongoId = getMongoPurchaseId(localPurchase)

  if (!mongoId) {
    throw new Error(
      'No se pudo identificar la compra en MongoDB.'
    )
  }

  const response = await authenticatedFetch(
    `${API_URL}/api/purchases/${encodeURIComponent(mongoId)}`,
    {
      method: 'DELETE',
    }
  )

  const data = await readJsonResponse(
    response,
    'eliminar la compra'
  )

  // Solo borrar localmente después de confirmar el borrado remoto.
  const remainingPurchases = readLocalPurchases().filter(
    (item) =>
      item.clientPurchaseId !== localPurchase.clientPurchaseId
  )

  saveLocalPurchases(remainingPurchases)

  await refreshLocalInventoryCosts()

  return {
    deletedCount: Number(data.deletedCount) || 1,
    localOnly: false,
    message: data.message || 'Compra eliminada correctamente.',
  }
}

// ======================================================
// SINCRONIZAR COMPRAS PENDIENTES
// ======================================================

export async function syncPendingPurchases() {
  if (!isBrowser() || syncInProgress) {
    return {
      synced: 0,
      pending: readLocalPurchases().filter(
        (item) => item.localSyncStatus !== 'synced'
      ).length,
    }
  }

  if (!isOnline()) {
    return {
      synced: 0,
      pending: readLocalPurchases().filter(
        (item) => item.localSyncStatus !== 'synced'
      ).length,
    }
  }

  syncInProgress = true

  let synced = 0

  try {
    const pendingPurchases = readLocalPurchases().filter(
      (item) => item.localSyncStatus !== 'synced'
    )

    for (const purchase of pendingPurchases) {
      try {
        const responseData = await sendPurchaseToServer(purchase)

        const serverPurchase =
          responseData.purchase || responseData

        const purchases = readLocalPurchases().map((item) => {
          if (
            item.clientPurchaseId !== purchase.clientPurchaseId
          ) {
            return item
          }

          return {
            ...item,
            ...(serverPurchase || {}),
            _id:
              serverPurchase?._id ||
              item._id ||
              item.clientPurchaseId,
            clientPurchaseId: item.clientPurchaseId,
            localSyncStatus: 'synced',
            syncedAt: new Date().toISOString(),
          }
        })

        saveLocalPurchases(purchases)
        synced += 1
      } catch (error) {
        console.warn(
          'La compra queda pendiente de sincronización:',
          purchase.clientPurchaseId,
          error.message
        )

        if (
          error.status === 401 ||
          error.status === 403 ||
          (error.status >= 400 && error.status < 500)
        ) {
          break
        }
      }
    }
  } finally {
    syncInProgress = false
  }

  if (synced > 0) {
    await refreshLocalInventoryCosts()
  }

  const pending = readLocalPurchases().filter(
    (item) => item.localSyncStatus !== 'synced'
  ).length

  return {
    synced,
    pending,
  }
}

// ======================================================
// CONSULTAR HISTORIAL
// ======================================================

export async function getRemotePurchases() {
  const localPurchases = readLocalPurchases()

  try {
    const response = await authenticatedFetch(
      `${API_URL}/api/purchases`
    )

    const data = await readJsonResponse(
      response,
      'consultar el historial de compras'
    )

    const remotePurchases = Array.isArray(data.purchases)
      ? data.purchases
      : []

    const remoteByClientId = new Map(
      remotePurchases
        .filter((item) => item.clientPurchaseId)
        .map((item) => [item.clientPurchaseId, item])
    )

    const updatedLocal = localPurchases.map((local) => {
      const remote = remoteByClientId.get(
        local.clientPurchaseId
      )

      if (!remote) return local

      remoteByClientId.delete(local.clientPurchaseId)

      return {
        ...local,
        ...remote,
        clientPurchaseId: local.clientPurchaseId,
        localSyncStatus: 'synced',
        syncedAt: local.syncedAt || new Date().toISOString(),
      }
    })

    const merged = [
      ...updatedLocal,
      ...Array.from(remoteByClientId.values()).map((item) => ({
        ...item,
        localSyncStatus: 'synced',
      })),
    ]

    saveLocalPurchases(merged)

    return merged.sort(
      (a, b) =>
        new Date(b.date || b.localCreatedAt).getTime() -
        new Date(a.date || a.localCreatedAt).getTime()
    )
  } catch (error) {
    console.warn(
      'No se pudo consultar MongoDB. Se muestra el historial local:',
      error.message
    )

    return localPurchases.sort(
      (a, b) =>
        new Date(b.date || b.localCreatedAt).getTime() -
        new Date(a.date || a.localCreatedAt).getTime()
    )
  }
}

// ======================================================
// ELIMINAR TODO EL HISTORIAL
// ======================================================

export async function deleteAllPurchases() {
  if (!isBrowser()) {
    throw new Error(
      'Esta operación solo está disponible en el navegador.'
    )
  }

  if (!isOnline()) {
    throw new Error(
      'Necesitás conexión a Internet para borrar el historial de compras.'
    )
  }

  ensureNoSyncInProgress()

  const response = await authenticatedFetch(
    `${API_URL}/api/purchases`,
    {
      method: 'DELETE',
    }
  )

  const data = await readJsonResponse(
    response,
    'eliminar el historial de compras'
  )

  localStorage.removeItem(PURCHASES_STORAGE_KEY)

  return {
    deletedCount: Number(data.deletedCount) || 0,
    message:
      data.message || 'Historial de compras eliminado correctamente.',
  }
}

export function getLocalPurchases() {
  return readLocalPurchases()
}
