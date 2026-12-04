
import { authenticatedFetch } from './authService'

const API_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:5000'

// Campos que pueden cambiar al registrar compras.
// No representan modificaciones estructurales del almacén.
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

// Consultar el inventario compartido de MongoDB.
export async function getRemoteInventory() {
  const response = await authenticatedFetch(
    `${API_URL}/api/inventory`
  )

  const data = await response.json()

  if (!response.ok) {
    throw new Error(
      data.message || 'No se pudo consultar el inventario.'
    )
  }

  return data.inventory
}

// Migrar por primera vez los ingredientes y recetas locales.
export async function initializeRemoteInventory(
  ingredients,
  recipes
) {
  const response = await authenticatedFetch(
    `${API_URL}/api/inventory/initialize`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ingredients,
        recipes,
      }),
    }
  )

  const data = await response.json()

  if (!response.ok) {
    const error = new Error(
      data.message || 'No se pudo inicializar el inventario.'
    )

    error.status = response.status
    error.inventory = data.inventory || null
    error.conflict = response.status === 409

    throw error
  }

  return data.inventory
}

// Enviar una actualización del inventario.
async function sendInventoryUpdate(
  ingredients,
  recipes,
  revision
) {
  const response = await authenticatedFetch(
    `${API_URL}/api/inventory`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ingredients,
        recipes,
        revision,
      }),
    }
  )

  const data = await response.json()

  if (!response.ok) {
    const error = new Error(
      data.message || 'No se pudo actualizar el inventario.'
    )

    error.status = response.status
    error.inventory = data.inventory || null
    error.conflict = response.status === 409

    throw error
  }

  return data.inventory
}

// Actualizar el inventario compartido.
//
// Si la revisión local está desactualizada:
// 1. Consulta la última versión de MongoDB.
// 2. Obtiene la revisión más reciente.
// 3. Reintenta guardar el snapshot local con esa revisión.
//
// Esta estrategia permite editar las recetas desde un solo
// dispositivo a la vez y sincronizar los cambios con todos
// los demás dispositivos.
//
// El backend mantiene la validación atómica de la revisión,
// por lo que un nuevo conflicto durante el reintento no se
// sobrescribe silenciosamente.
export async function updateRemoteInventory(
  ingredients,
  recipes,
  revision
) {
  try {
    return await sendInventoryUpdate(
      ingredients,
      recipes,
      revision
    )
  } catch (error) {
    if (error.status !== 409 && !error.conflict) {
      throw error
    }

    console.warn(
      'Conflicto de revisión. Consultando la última versión del inventario para reintentar la sincronización...'
    )

    let remote

    try {
      remote = await getRemoteInventory()
    } catch (refreshError) {
      console.error(
        'No se pudo consultar el inventario actualizado:',
        refreshError.message
      )

      throw error
    }

    if (
      !remote ||
      remote.initialized !== true
    ) {
      console.error(
        'No se puede reintentar: MongoDB no devuelve un inventario inicializado.',
        remote
      )

      error.inventory = remote || error.inventory
      error.conflict = true

      throw error
    }

    const latestRevision = Number(remote.revision)

    if (!Number.isInteger(latestRevision)) {
      console.error(
        'No se puede reintentar: la revisión remota no es un número entero.',
        remote.revision
      )

      error.inventory = remote
      error.conflict = true

      throw error
    }

    console.warn(
      'Reintentando la actualización con la revisión más reciente de MongoDB:',
      latestRevision
    )

    try {
      return await sendInventoryUpdate(
        ingredients,
        recipes,
        latestRevision
      )
    } catch (retryError) {
      console.error(
        'No se pudo completar el reintento de sincronización:',
        retryError.message
      )

      retryError.inventory =
        retryError.inventory || remote

      retryError.conflict =
        retryError.status === 409 ||
        retryError.conflict === true

      throw retryError
    }
  }
}
