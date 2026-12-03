
import { authenticatedFetch } from './authService'

const API_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:5000'

// Registrar una compra en MongoDB.
export async function createRemotePurchase(purchase) {
  const response = await authenticatedFetch(
    `${API_URL}/api/purchases`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(purchase),
    }
  )

  const data = await response.json()

  if (!response.ok) {
    const error = new Error(
      data.message || 'No se pudo registrar la compra.'
    )

    error.status = response.status
    throw error
  }

  return data
}

// Consultar el historial de compras.
export async function getRemotePurchases() {
  const response = await authenticatedFetch(
    `${API_URL}/api/purchases`
  )

  const data = await response.json()

  if (!response.ok) {
    throw new Error(
      data.message || 'No se pudo consultar el historial de compras.'
    )
  }

  return Array.isArray(data.purchases)
    ? data.purchases
    : []
}
