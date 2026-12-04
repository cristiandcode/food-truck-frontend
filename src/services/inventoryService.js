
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

// Ordenar objetos recursivamente para comparar estructuras
// aunque las propiedades lleguen en distinto orden.
function normalizeForComparison(value) {
  if (Array.isArray(value)) {
    return value.map(normalizeForComparison)
  }

  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        result[key] = normalizeForComparison(value[key])
        return result
      }, {})
  }

  return value
}

// Eliminar de la comparación exclusivamente los campos
// económicos que administra el módulo de Compras.
function getStructuralIngredients(ingredients) {
  if (!Array.isArray(ingredients)) return null

  return ingredients
    .map((ingredient) => {
      const structuralIngredient = {
        ...ingredient,
      }

      PURCHASE_COST_FIELDS.forEach((field) => {
        delete structuralIngredient[field]
      })

      return structuralIngredient
    })
    .sort((a, b) =>
      String(a.id).localeCompare(String(b.id))
    )
}

// Comprobar si la estructura local y remota coincide.
// Además, mostrar los datos para localizar diferencias.
function hasSameInventoryStructure(
  localIngredients,
  localRecipes,
  remoteIngredients,
  remoteRecipes
) {
  if (
    !Array.isArray(localIngredients) ||
    !Array.isArray(remoteIngredients) ||
    !localRecipes ||
    typeof localRecipes !== 'object' ||
    !remoteRecipes ||
    typeof remoteRecipes !== 'object'
  ) {
    console.error(
      'DIAGNÓSTICO: estructura de inventario no válida.',
      {
        localIngredientsIsArray: Array.isArray(localIngredients),
        remoteIngredientsIsArray: Array.isArray(remoteIngredients),
        localRecipes,
        remoteRecipes,
      }
    )

    return false
  }

  const localStructure = {
    ingredients: getStructuralIngredients(localIngredients),
    recipes: normalizeForComparison(localRecipes),
  }

  const remoteStructure = {
    ingredients: getStructuralIngredients(remoteIngredients),
    recipes: normalizeForComparison(remoteRecipes),
  }

  const ingredientsMatch =
    JSON.stringify(localStructure.ingredients) ===
    JSON.stringify(remoteStructure.ingredients)

  const recipesMatch =
    JSON.stringify(localStructure.recipes) ===
    JSON.stringify(remoteStructure.recipes)

  console.log('DIAGNÓSTICO DE INVENTARIO:', {
    ingredientsMatch,
    recipesMatch,

    localIngredients: localStructure.ingredients,
    remoteIngredients: remoteStructure.ingredients,

    localRecipes: localStructure.recipes,
    remoteRecipes: remoteStructure.recipes,
  })

  return ingredientsMatch && recipesMatch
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
// Si la revisión está desactualizada, solo se reintenta
// automáticamente cuando se comprueba que la estructura
// local y remota es idéntica.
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
      'Conflicto de revisión. Comprobando si el cambio corresponde únicamente a costes de compras...'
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
        'DIAGNÓSTICO: MongoDB no devuelve un inventario inicializado.',
        remote
      )

      error.inventory = remote || error.inventory
      error.conflict = true

      throw error
    }

    const structuresMatch = hasSameInventoryStructure(
      ingredients,
      recipes,
      remote.ingredients,
      remote.recipes
    )

    if (!structuresMatch) {
      console.warn(
        'Se detectaron diferencias estructurales. Se conserva el conflicto para evitar sobrescribir cambios.'
      )

      error.inventory = remote || error.inventory
      error.conflict = true

      throw error
    }

    const latestRevision = Number(remote.revision)

    if (!Number.isInteger(latestRevision)) {
      console.error(
        'DIAGNÓSTICO: la revisión remota no es un número entero.',
        remote.revision
      )

      throw error
    }

    console.log(
      'La estructura coincide. Reintentando con la revisión actualizada:',
      latestRevision
    )

    // Se conserva el contenido local y se utiliza la revisión
    // actual del servidor. El backend sigue validando el conflicto.
    return await sendInventoryUpdate(
      ingredients,
      recipes,
      latestRevision
    )
  }
}
