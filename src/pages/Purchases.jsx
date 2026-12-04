
import { useEffect, useMemo, useState } from 'react'

import {
  createRemotePurchase,
  updateRemotePurchase,
  deleteRemotePurchase,
  deleteAllPurchases,
  getRemotePurchases,
  syncPendingPurchases,
} from '../services/purchaseService'

const UNIT_OPTIONS = [
  { value: 'kg', label: 'Kilogramos (kg)' },
  { value: 'g', label: 'Gramos (g)' },
  { value: 'l', label: 'Litros (l)' },
  { value: 'ml', label: 'Mililitros (ml)' },
  { value: 'unidad', label: 'Unidades' },
]

const VAT_OPTIONS = [0, 4, 10, 21]

function getBaseUnit(unit) {
  if (unit === 'kg' || unit === 'g') return 'g'
  if (unit === 'l' || unit === 'ml') return 'ml'
  return 'unidad'
}

function getConversionFactor(unit) {
  if (unit === 'kg' || unit === 'l') return 1000
  return 1
}

function formatMoney(value) {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
  }).format(Number(value) || 0)
}

function formatQuantity(value) {
  return new Intl.NumberFormat('es-ES', {
    maximumFractionDigits: 4,
  }).format(Number(value) || 0)
}

function getToday() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function getDateInputValue(value) {
  if (!value) return getToday()

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return getToday()

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function createEmptyItem() {
  return {
    id: `${Date.now()}-${Math.random()}`,
    ingredientId: '',
    packagesCount: '1',
    packageContent: '',
    purchaseUnit: 'kg',
    yieldPercentage: '100',
    packagePrice: '',
    vatRate: '10',
    vatDeductible: true,
  }
}

function calculateItem(item) {
  const packagesCount = Number(item.packagesCount) || 0
  const packageContent = Number(item.packageContent) || 0
  const packagePrice = Number(item.packagePrice) || 0
  const vatRate = Number(item.vatRate) || 0
  const yieldPercentage = Number(item.yieldPercentage) || 0

  const gross = packagesCount * packagePrice

  const vat = vatRate > 0
    ? gross * vatRate / (100 + vatRate)
    : 0

  const net = gross - vat
  const effectiveCost = item.vatDeductible ? net : gross

  const usableQuantity =
    packagesCount *
    packageContent *
    getConversionFactor(item.purchaseUnit) *
    (yieldPercentage / 100)

  const costPerBaseUnit =
    usableQuantity > 0
      ? effectiveCost / usableQuantity
      : 0

  return {
    gross,
    vat,
    net,
    effectiveCost,
    usableQuantity,
    costPerBaseUnit,
    baseUnit: getBaseUnit(item.purchaseUnit),
  }
}

function formatDate(value) {
  if (!value) return '—'

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return '—'

  return date.toLocaleDateString('es-ES')
}

function isPurchaseSynced(purchase) {
  return (
    purchase.localSyncStatus === 'synced' ||
    Boolean(purchase._id && purchase._id !== purchase.clientPurchaseId)
  )
}

export default function Purchases({
  ingredients = [],
  onPurchaseCreated,
}) {
  const [purchases, setPurchases] = useState([])
  const [date, setDate] = useState(getToday())
  const [supplier, setSupplier] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState([createEmptyItem()])

  const [loading, setLoading] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [deletingHistory, setDeletingHistory] = useState(false)
  const [deletingPurchaseId, setDeletingPurchaseId] = useState(null)

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )

  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [expandedPurchase, setExpandedPurchase] = useState(null)
  const [editingPurchase, setEditingPurchase] = useState(null)

  const activeIngredients = useMemo(
    () => ingredients.filter((ingredient) => ingredient.id != null),
    [ingredients]
  )

  const totals = useMemo(() => {
    return items.reduce(
      (result, item) => {
        const calculation = calculateItem(item)

        result.gross += calculation.gross
        result.vat += calculation.vat
        result.net += calculation.net
        result.effectiveCost += calculation.effectiveCost

        return result
      },
      {
        gross: 0,
        vat: 0,
        net: 0,
        effectiveCost: 0,
      }
    )
  }, [items])

  const pendingCount = useMemo(
    () => purchases.filter((purchase) => !isPurchaseSynced(purchase)).length,
    [purchases]
  )

  async function loadPurchases() {
    setLoadingHistory(true)

    try {
      const result = await getRemotePurchases()
      setPurchases(Array.isArray(result) ? result : [])
    } catch (err) {
      setError(
        err.message || 'No se pudo cargar el historial de compras.'
      )
    } finally {
      setLoadingHistory(false)
    }
  }

  function resetForm() {
    setEditingPurchase(null)
    setDate(getToday())
    setSupplier('')
    setInvoiceNumber('')
    setNotes('')
    setItems([createEmptyItem()])
  }

  function startEditingPurchase(purchase) {
    if (loading || syncing || deletingHistory || deletingPurchaseId) {
      return
    }

    setEditingPurchase(purchase)
    setDate(getDateInputValue(purchase.date))
    setSupplier(purchase.supplier || '')
    setInvoiceNumber(purchase.invoiceNumber || '')
    setNotes(purchase.notes || '')

    setItems(
      (purchase.items || []).map((item, index) => ({
        id: `${Date.now()}-${index}-${Math.random()}`,
        ingredientId: String(item.ingredientId ?? ''),
        packagesCount: String(item.packagesCount ?? 1),
        packageContent: String(item.packageContent ?? ''),
        purchaseUnit: item.purchaseUnit || 'kg',
        yieldPercentage: String(item.yieldPercentage ?? 100),
        packagePrice: String(item.packagePrice ?? ''),
        vatRate: String(item.vatRate ?? 10),
        vatDeductible: Boolean(item.vatDeductible),
      }))
    )

    setExpandedPurchase(
      purchase.clientPurchaseId || purchase._id
    )

    setError('')
    setNotice('Estás editando una compra existente.')

    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    })
  }

  function cancelEditingPurchase() {
    resetForm()
    setError('')
    setNotice('Edición cancelada. La compra original no se modificó.')
  }

  async function handleSync() {
    if (!isOnline || syncing || deletingHistory || loading) return

    setSyncing(true)
    setError('')
    setNotice('')

    try {
      const result = await syncPendingPurchases()

      await loadPurchases()

      if (result.pending === 0) {
        setNotice('Todas las compras están sincronizadas.')
      } else if (result.synced > 0) {
        setNotice(
          `Se sincronizaron ${result.synced} compra(s). Quedan ${result.pending} pendiente(s).`
        )
      } else {
        setNotice(
          `Hay ${result.pending} compra(s) pendiente(s) de sincronización.`
        )
      }
    } catch (err) {
      setError(
        err.message || 'No se pudieron sincronizar las compras.'
      )
    } finally {
      setSyncing(false)
    }
  }

  async function handleDeleteAllPurchases() {
    if (
      !isOnline ||
      deletingHistory ||
      loading ||
      syncing ||
      loadingHistory ||
      deletingPurchaseId ||
      purchases.length === 0
    ) {
      return
    }

    const purchaseCount = purchases.length

    const confirmed = window.confirm(
      `¿Estás seguro de que querés borrar TODO el historial de compras?\n\n` +
      `Se eliminarán ${purchaseCount} compra(s) de MongoDB y de este dispositivo.\n\n` +
      `Esta acción no se puede deshacer.\n\n` +
      `Los ingredientes, recetas, existencias y costes actuales del Almacén NO se modificarán.`
    )

    if (!confirmed) return

    setDeletingHistory(true)
    setError('')
    setNotice('')

    try {
      const result = await deleteAllPurchases()

      setPurchases([])
      setExpandedPurchase(null)

      if (editingPurchase) {
        resetForm()
      }

      setNotice(
        `Historial eliminado correctamente. Se borraron ${result.deletedCount} compra(s) de MongoDB y se limpió el historial local. Los costes y el inventario se conservaron.`
      )
    } catch (err) {
      setError(
        err.message || 'No se pudo eliminar el historial de compras.'
      )
    } finally {
      setDeletingHistory(false)
    }
  }

  async function handleDeletePurchase(purchase) {
    if (
      !isOnline ||
      loading ||
      syncing ||
      deletingHistory ||
      deletingPurchaseId
    ) {
      return
    }

    const confirmed = window.confirm(
      `¿Querés eliminar esta compra?\n\n` +
      `Proveedor: ${purchase.supplier || 'Sin especificar'}\n` +
      `Fecha: ${formatDate(purchase.date)}\n` +
      `Total: ${formatMoney(purchase.totalGross)}\n\n` +
      `Esta acción no se puede deshacer.`
    )

    if (!confirmed) return

    const purchaseId =
      purchase.clientPurchaseId || purchase._id

    setDeletingPurchaseId(purchaseId)
    setError('')
    setNotice('')

    try {
      await deleteRemotePurchase(purchase)

      setPurchases((current) =>
        current.filter(
          (item) =>
            (item.clientPurchaseId || item._id) !== purchaseId
        )
      )

      if (
        editingPurchase &&
        (editingPurchase.clientPurchaseId || editingPurchase._id) === purchaseId
      ) {
        resetForm()
      }

      setExpandedPurchase(null)

      setNotice(
        'La compra se eliminó correctamente. Los costes vigentes se actualizaron en el Almacén.'
      )

      if (typeof onPurchaseCreated === 'function') {
        onPurchaseCreated()
      }
    } catch (err) {
      setError(
        err.message || 'No se pudo eliminar la compra.'
      )
    } finally {
      setDeletingPurchaseId(null)
    }
  }

  useEffect(() => {
    loadPurchases()

    const handleOnline = async () => {
      setIsOnline(true)

      try {
        await syncPendingPurchases()
        await loadPurchases()
      } catch (err) {
        console.warn('No se pudieron sincronizar las compras:', err)
      }
    }

    const handleOffline = () => {
      setIsOnline(false)
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  function updateItem(itemId, field, value) {
    setItems((current) =>
      current.map((item) =>
        item.id === itemId
          ? { ...item, [field]: value }
          : item
      )
    )
  }

  function addItem() {
    setItems((current) => [...current, createEmptyItem()])
  }

  function removeItem(itemId) {
    setItems((current) => {
      if (current.length <= 1) return current

      return current.filter((item) => item.id !== itemId)
    })
  }

  function validatePurchase() {
    if (!date) return 'Seleccioná la fecha de la compra.'

    if (!items.length) {
      return 'Agregá al menos un artículo.'
    }

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]

      const ingredient = activeIngredients.find(
        (entry) => String(entry.id) === String(item.ingredientId)
      )

      if (!ingredient) {
        return `Seleccioná un ingrediente válido en el artículo ${index + 1}.`
      }

      if (
        !Number.isFinite(Number(item.packagesCount)) ||
        Number(item.packagesCount) <= 0
      ) {
        return `La cantidad de paquetes del artículo ${index + 1} debe ser mayor que cero.`
      }

      if (
        !Number.isFinite(Number(item.packageContent)) ||
        Number(item.packageContent) <= 0
      ) {
        return `El contenido por paquete del artículo ${index + 1} debe ser mayor que cero.`
      }

      if (
        !Number.isFinite(Number(item.packagePrice)) ||
        Number(item.packagePrice) < 0
      ) {
        return `El precio del artículo ${index + 1} no es válido.`
      }

      if (
        !Number.isFinite(Number(item.yieldPercentage)) ||
        Number(item.yieldPercentage) <= 0 ||
        Number(item.yieldPercentage) > 100
      ) {
        return `El rendimiento del artículo ${index + 1} debe estar entre 0 y 100 %.`
      }
    }

    return ''
  }

  async function handleSubmit(event) {
    event.preventDefault()

    setError('')
    setNotice('')

    const validationError = validatePurchase()

    if (validationError) {
      setError(validationError)
      return
    }

    const deviceId =
      localStorage.getItem('lubinin_device_id') || 'unknown-device'

    const clientPurchaseId = editingPurchase
      ? editingPurchase.clientPurchaseId
      : `purchase-${deviceId}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}`

    if (!clientPurchaseId) {
      setError('La compra que intentás editar no tiene un identificador válido.')
      return
    }

    const purchaseDate = new Date(
      `${date}T12:00:00`
    ).toISOString()

    const payload = {
      ...(editingPurchase?._id
        ? { _id: editingPurchase._id }
        : {}),
      clientPurchaseId,
      date: purchaseDate,
      supplier: supplier.trim(),
      invoiceNumber: invoiceNumber.trim(),
      notes: notes.trim(),
      deviceId,
      items: items.map((item) => {
        const ingredient = activeIngredients.find(
          (entry) => String(entry.id) === String(item.ingredientId)
        )

        return {
          ingredientId: String(ingredient.id),
          ingredientName: ingredient.name,
          category: ingredient.category || '',
          packagesCount: Number(item.packagesCount),
          packageContent: Number(item.packageContent),
          purchaseUnit: item.purchaseUnit,
          baseUnit: getBaseUnit(item.purchaseUnit),
          yieldPercentage: Number(item.yieldPercentage),
          packagePrice: Number(item.packagePrice),
          vatRate: Number(item.vatRate),
          vatDeductible: Boolean(item.vatDeductible),
        }
      }),
    }

    setLoading(true)

    try {
      const savedPurchase = editingPurchase
        ? await updateRemotePurchase(payload)
        : await createRemotePurchase(payload)

      const synced = isPurchaseSynced(savedPurchase)

      if (editingPurchase) {
        setNotice(
          synced
            ? 'La compra se modificó y sincronizó correctamente.'
            : 'Los cambios se guardaron en este dispositivo y están pendientes de sincronización.'
        )
      } else {
        setNotice(
          synced
            ? 'La compra se guardó y sincronizó correctamente.'
            : 'La compra se guardó en este dispositivo. Quedó pendiente de sincronización.'
        )
      }

      resetForm()

      await loadPurchases()

      if (typeof onPurchaseCreated === 'function') {
        onPurchaseCreated()
      }
    } catch (err) {
      setError(
        err.message || (
          editingPurchase
            ? 'No se pudo modificar la compra.'
            : 'No se pudo guardar la compra en este dispositivo.'
        )
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-800">
          Compras y costes
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          Registrá las facturas de tus proveedores y calculá el coste
          real de cada ingrediente.
        </p>
      </div>

      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${
        isOnline
          ? 'border-green-200 bg-green-50'
          : 'border-amber-200 bg-amber-50'
      }`}>
        <div>
          <p className={`text-sm font-semibold ${
            isOnline ? 'text-green-800' : 'text-amber-800'
          }`}>
            {isOnline ? 'Con conexión a Internet' : 'Modo sin conexión'}
          </p>
          <p className="text-xs text-gray-600">
            {pendingCount > 0
              ? `${pendingCount} compra(s) pendiente(s) de sincronización`
              : 'No hay compras pendientes'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleSync}
          disabled={!isOnline || syncing || deletingHistory || pendingCount === 0}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {syncing ? 'Sincronizando...' : 'Sincronizar pendientes'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
          {notice}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:p-6"
      >
        <div>
          <h3 className="text-lg font-semibold text-gray-800">
            {editingPurchase ? 'Editar compra' : 'Nueva compra'}
          </h3>

          {editingPurchase && (
            <p className="mt-1 text-sm font-medium text-blue-700">
              Estás modificando una factura existente. Las ventas anteriores
              conservarán sus costes históricos.
            </p>
          )}

          <p className="text-sm text-gray-500">
            Una compra puede incluir varios ingredientes de la misma factura.
            También podés registrarla sin Internet.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">
              Fecha
            </span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="w-full rounded-lg border border-gray-300 p-2.5"
              required
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">
              Proveedor
            </span>
            <input
              type="text"
              value={supplier}
              onChange={(event) => setSupplier(event.target.value)}
              placeholder="Ej. Mercadona"
              className="w-full rounded-lg border border-gray-300 p-2.5"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">
              Nº de factura o ticket
            </span>
            <input
              type="text"
              value={invoiceNumber}
              onChange={(event) => setInvoiceNumber(event.target.value)}
              placeholder="Opcional"
              className="w-full rounded-lg border border-gray-300 p-2.5"
            />
          </label>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold text-gray-800">
              Artículos de la compra
            </h4>

            <button
              type="button"
              onClick={addItem}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              + Agregar artículo
            </button>
          </div>

          {activeIngredients.length === 0 && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              Todavía no hay ingredientes disponibles en Almacén.
              Primero necesitás crear los ingredientes que vas a comprar.
            </p>
          )}

          {items.map((item, index) => {
            const calculation = calculateItem(item)

            return (
              <div
                key={item.id}
                className="space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4"
              >
                <div className="flex items-center justify-between">
                  <h5 className="font-semibold text-gray-700">
                    Artículo {index + 1}
                  </h5>

                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="text-sm font-medium text-red-600 hover:text-red-800"
                    >
                      Eliminar
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <label className="block md:col-span-2">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      Ingrediente o consumible
                    </span>
                    <select
                      value={item.ingredientId}
                      onChange={(event) =>
                        updateItem(item.id, 'ingredientId', event.target.value)
                      }
                      className="w-full rounded-lg border border-gray-300 bg-white p-2.5"
                      required
                    >
                      <option value="">Seleccionar ingrediente...</option>
                      {activeIngredients.map((ingredient) => (
                        <option
                          key={ingredient.id}
                          value={String(ingredient.id)}
                        >
                          {ingredient.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      Cantidad de paquetes
                    </span>
                    <input
                      type="number"
                      min="0.000001"
                      step="any"
                      value={item.packagesCount}
                      onChange={(event) =>
                        updateItem(item.id, 'packagesCount', event.target.value)
                      }
                      className="w-full rounded-lg border border-gray-300 bg-white p-2.5"
                      required
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      Contenido por paquete
                    </span>
                    <input
                      type="number"
                      min="0.000001"
                      step="any"
                      value={item.packageContent}
                      onChange={(event) =>
                        updateItem(item.id, 'packageContent', event.target.value)
                      }
                      placeholder="Ej. 30 para 30 unidades"
                      className="w-full rounded-lg border border-gray-300 bg-white p-2.5"
                      required
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      Unidad de compra
                    </span>
                    <select
                      value={item.purchaseUnit}
                      onChange={(event) =>
                        updateItem(item.id, 'purchaseUnit', event.target.value)
                      }
                      className="w-full rounded-lg border border-gray-300 bg-white p-2.5"
                    >
                      {UNIT_OPTIONS.map((unit) => (
                        <option key={unit.value} value={unit.value}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      Precio por paquete (IVA incluido)
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.packagePrice}
                      onChange={(event) =>
                        updateItem(item.id, 'packagePrice', event.target.value)
                      }
                      placeholder="Ej. 12.50"
                      className="w-full rounded-lg border border-gray-300 bg-white p-2.5"
                      required
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      IVA
                    </span>
                    <select
                      value={item.vatRate}
                      onChange={(event) =>
                        updateItem(item.id, 'vatRate', event.target.value)
                      }
                      className="w-full rounded-lg border border-gray-300 bg-white p-2.5"
                    >
                      {VAT_OPTIONS.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate} %
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">
                      Rendimiento aprovechable
                    </span>
                    <div className="relative">
                      <input
                        type="number"
                        min="0.01"
                        max="100"
                        step="any"
                        value={item.yieldPercentage}
                        onChange={(event) =>
                          updateItem(
                            item.id,
                            'yieldPercentage',
                            event.target.value
                          )
                        }
                        className="w-full rounded-lg border border-gray-300 bg-white p-2.5 pr-9"
                        required
                      />
                      <span className="absolute right-3 top-2.5 text-gray-500">
                        %
                      </span>
                    </div>
                  </label>
                </div>

                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={item.vatDeductible}
                    onChange={(event) =>
                      updateItem(
                        item.id,
                        'vatDeductible',
                        event.target.checked
                      )
                    }
                    className="mt-1"
                  />
                  <span>
                    IVA deducible. Si lo marcás, el coste del ingrediente se
                    calcula sin IVA; si no, se incluye el IVA en el coste.
                  </span>
                </label>

                <div className="grid grid-cols-2 gap-3 rounded-lg bg-white p-3 md:grid-cols-4">
                  <div>
                    <p className="text-xs text-gray-500">Total del artículo</p>
                    <p className="font-semibold text-gray-800">
                      {formatMoney(calculation.gross)}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-gray-500">Cantidad útil</p>
                    <p className="font-semibold text-gray-800">
                      {formatQuantity(calculation.usableQuantity)}{' '}
                      {calculation.baseUnit}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-gray-500">Coste efectivo</p>
                    <p className="font-semibold text-gray-800">
                      {formatMoney(calculation.effectiveCost)}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-gray-500">
                      Coste por {calculation.baseUnit}
                    </p>
                    <p className="font-bold text-blue-700">
                      {formatMoney(calculation.costPerBaseUnit)}
                    </p>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-700">
            Observaciones
          </span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            placeholder="Información adicional de la compra..."
            className="w-full rounded-lg border border-gray-300 p-2.5"
          />
        </label>

        <div className="rounded-xl bg-gray-100 p-4">
          <h4 className="mb-3 font-semibold text-gray-800">
            Resumen de la compra
          </h4>

          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-gray-600">Total con IVA</span>
              <strong>{formatMoney(totals.gross)}</strong>
            </div>

            <div className="flex justify-between gap-4">
              <span className="text-gray-600">IVA incluido</span>
              <strong>{formatMoney(totals.vat)}</strong>
            </div>

            <div className="flex justify-between gap-4">
              <span className="text-gray-600">Base imponible</span>
              <strong>{formatMoney(totals.net)}</strong>
            </div>

            <div className="flex justify-between gap-4 border-t border-gray-300 pt-2">
              <span className="font-semibold text-gray-800">
                Coste efectivo de los artículos
              </span>
              <strong className="text-lg text-blue-700">
                {formatMoney(totals.effectiveCost)}
              </strong>
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={
            loading ||
            deletingHistory ||
            syncing ||
            activeIngredients.length === 0
          }
          className="w-full rounded-lg bg-blue-600 px-5 py-3 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading
            ? 'Guardando...'
            : editingPurchase
              ? 'Guardar cambios'
              : isOnline
                ? 'Registrar compra'
                : 'Guardar compra sin conexión'}
        </button>

        {editingPurchase && (
          <button
            type="button"
            onClick={cancelEditingPurchase}
            disabled={loading}
            className="w-full rounded-lg border border-gray-300 bg-white px-5 py-3 font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar edición
          </button>
        )}
      </form>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold text-gray-800">
            Historial de compras
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadPurchases}
              disabled={
                loadingHistory ||
                deletingHistory ||
                syncing ||
                loading ||
                deletingPurchaseId !== null
              }
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loadingHistory ? 'Actualizando...' : 'Actualizar'}
            </button>

            <button
              type="button"
              onClick={handleDeleteAllPurchases}
              disabled={
                !isOnline ||
                purchases.length === 0 ||
                deletingHistory ||
                loadingHistory ||
                loading ||
                syncing ||
                deletingPurchaseId !== null
              }
              title={
                !isOnline
                  ? 'Necesitás conexión a Internet para borrar el historial'
                  : 'Borrar todas las compras del historial'
              }
              className="rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {deletingHistory ? 'Borrando historial...' : 'Borrar todo el historial'}
            </button>
          </div>
        </div>

        {!isOnline && purchases.length > 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            Para editar o eliminar compras sincronizadas necesitás conexión
            a Internet. Las operaciones deben confirmarse en MongoDB para
            evitar que reaparezcan al sincronizar.
          </p>
        )}

        {loadingHistory ? (
          <p className="text-sm text-gray-500">
            Cargando compras...
          </p>
        ) : purchases.length === 0 ? (
          <p className="rounded-lg border border-dashed border-gray-300 p-5 text-center text-sm text-gray-500">
            Todavía no hay compras registradas.
          </p>
        ) : (
          <div className="space-y-3">
            {purchases.map((purchase) => {
              const purchaseKey =
                purchase.clientPurchaseId || purchase._id

              const isExpanded =
                expandedPurchase === purchaseKey

              const synced = isPurchaseSynced(purchase)

              const isDeleting =
                deletingPurchaseId === purchaseKey

              return (
                <div
                  key={purchaseKey}
                  className="overflow-hidden rounded-xl border border-gray-200 bg-white"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPurchase(
                        isExpanded ? null : purchaseKey
                      )
                    }
                    className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-gray-50"
                  >
                    <div>
                      <p className="font-semibold text-gray-800">
                        {purchase.supplier || 'Proveedor sin especificar'}
                      </p>

                      <p className="text-sm text-gray-500">
                        {formatDate(purchase.date)}
                        {purchase.invoiceNumber
                          ? ` · Factura ${purchase.invoiceNumber}`
                          : ''}
                      </p>

                      <p className="text-xs text-gray-500">
                        {purchase.items?.length || 0} artículo(s)
                      </p>

                      <span className={`mt-2 inline-flex rounded-full px-2 py-1 text-xs font-medium ${
                        synced
                          ? 'bg-green-100 text-green-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {synced
                          ? 'Sincronizada'
                          : 'Pendiente de sincronización'}
                      </span>
                    </div>

                    <div className="text-right">
                      <p className="font-bold text-gray-800">
                        {formatMoney(purchase.totalGross)}
                      </p>

                      <span className="text-xs text-blue-600">
                        {isExpanded ? 'Ocultar detalle' : 'Ver detalle'}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="space-y-3 border-t border-gray-200 bg-gray-50 p-4">
                      {(purchase.items || []).map((item, index) => (
                        <div
                          key={`${item.ingredientId}-${index}`}
                          className="flex flex-wrap justify-between gap-2 text-sm"
                        >
                          <div>
                            <p className="font-medium text-gray-800">
                              {item.ingredientName || item.name}
                            </p>

                            <p className="text-xs text-gray-500">
                              {formatQuantity(item.packagesCount)} paquete(s)
                              · {formatQuantity(item.packageContent)}{' '}
                              {item.purchaseUnit} por paquete
                            </p>

                            <p className="text-xs text-gray-500">
                              Coste por {item.baseUnit}:{' '}
                              {formatMoney(item.costPerBaseUnit)}
                            </p>
                          </div>

                          <div className="text-right">
                            <p className="font-semibold text-gray-800">
                              {formatMoney(item.totalGross)}
                            </p>

                            <p className="text-xs text-gray-500">
                              IVA {item.vatRate} %
                            </p>
                          </div>
                        </div>
                      ))}

                      {purchase.notes && (
                        <p className="border-t border-gray-200 pt-2 text-sm text-gray-600">
                          {purchase.notes}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 border-t border-gray-200 pt-3">
                        <button
                          type="button"
                          onClick={() => startEditingPurchase(purchase)}
                          disabled={
                            !isOnline ||
                            loading ||
                            syncing ||
                            deletingHistory ||
                            deletingPurchaseId !== null
                          }
                          title={
                            !isOnline
                              ? 'Necesitás conexión para editar una compra sincronizada'
                              : 'Editar esta factura'
                          }
                          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Editar compra
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeletePurchase(purchase)}
                          disabled={
                            !isOnline ||
                            loading ||
                            syncing ||
                            deletingHistory ||
                            deletingPurchaseId !== null
                          }
                          title={
                            !isOnline
                              ? 'Necesitás conexión para eliminar una compra sincronizada'
                              : 'Eliminar esta factura'
                          }
                          className="rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isDeleting ? 'Eliminando...' : 'Eliminar compra'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
