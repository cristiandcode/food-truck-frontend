import { useCallback, useEffect, useMemo, useState } from 'react'
import { getRemoteSales } from '../services/salesService'

const SALES_STORAGE_KEY = 'lubinin_sales'
const RECIPES_STORAGE_KEY = 'lubinin_inventory_recipes'

const money = (value) =>
  new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
  }).format(Number(value) || 0)

const percentage = (value) =>
  `${(Number(value) || 0).toFixed(1).replace('.', ',')}%`

const roundMoney = (value) =>
  Math.round((Number(value) + Number.EPSILON) * 100) / 100

function getLocalDate(value) {
  if (!value) return ''

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return ''

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function getSavedSales() {
  try {
    const saved = localStorage.getItem(SALES_STORAGE_KEY)

    if (!saved) return []

    const parsed = JSON.parse(saved)

    return Array.isArray(parsed) ? parsed : []
  } catch (error) {
    console.error('Error al recuperar las ventas locales:', error)
    return []
  }
}

function mergeSales(localSales, remoteSales) {
  const salesMap = new Map()

  localSales.forEach((sale) => {
    const id = String(sale.id || sale.clientSaleId || '')

    if (id) {
      salesMap.set(id, {
        ...sale,
        id,
      })
    }
  })

  remoteSales.forEach((remoteSale) => {
    const id = String(
      remoteSale.clientSaleId || remoteSale.id || ''
    )

    if (!id) return

    const localSale = salesMap.get(id)

    const localCancellationPending =
      localSale?.status === 'cancelled' &&
      remoteSale.status !== 'cancelled'

    salesMap.set(id, {
      ...(localSale || {}),
      ...remoteSale,
      id,
      syncStatus: 'synced',
      ...(localCancellationPending
        ? {
            status: 'cancelled',
            cancelledAt:
              localSale.cancelledAt || remoteSale.cancelledAt,
            cancelSynced: false,
          }
        : {}),
    })
  })

  return Array.from(salesMap.values())
}

function isCancelled(sale) {
  return (
    sale.status === 'cancelled' ||
    Boolean(sale.cancelledAt)
  )
}

/* =========================================================
   LECTURA COMPATIBLE DE INGREDIENTES HISTÓRICOS
========================================================= */

// Nombre del ingrediente: admite las distintas estructuras
// que pueden aparecer en fotografías históricas.
function getIngredientName(ingredient) {
  return (
    ingredient?.ingredientName ||
    ingredient?.name ||
    ingredient?.nameSnapshot ||
    ingredient?.ingredient ||
    'Ingrediente sin nombre'
  )
}

// Cantidad total consumida en la venta.
function getIngredientQuantity(ingredient) {
  return (
    ingredient?.totalQuantity ??
    ingredient?.quantity ??
    ingredient?.quantityPerUnit ??
    ingredient?.consumedQuantity ??
    ingredient?.amount ??
    null
  )
}

// Unidad de medida.
function getIngredientUnit(ingredient) {
  return (
    ingredient?.unit ||
    ingredient?.baseUnit ||
    ingredient?.measurementUnit ||
    ''
  )
}

// Coste total histórico del ingrediente.
// Se prioriza totalCost porque representa el coste de toda
// la cantidad consumida en esta línea de venta.
function getIngredientTotalCost(ingredient) {
  const possibleValues = [
    ingredient?.totalCost,
    ingredient?.costTotal,
    ingredient?.lineTotal,
    ingredient?.totalIngredientCost,
    ingredient?.cost,
  ]

  for (const value of possibleValues) {
    if (
      value !== null &&
      value !== undefined &&
      value !== '' &&
      Number.isFinite(Number(value))
    ) {
      return Number(value)
    }
  }

  return null
}

function isIngredientCostAvailable(ingredient) {
  const explicitAvailability =
    ingredient?.costAvailable ??
    ingredient?.available ??
    ingredient?.hasCost

  const totalCost = getIngredientTotalCost(ingredient)

  return (
    explicitAvailability !== false &&
    totalCost !== null
  )
}

// Obtiene los ingredientes guardados en la fotografía histórica.
function getSnapshotIngredients(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    return []
  }

  const possibleArrays = [
    snapshot.ingredients,
    snapshot.ingredientCosts,
    snapshot.items,
    snapshot.consumption,
  ]

  return (
    possibleArrays.find((value) => Array.isArray(value)) || []
  )
}

/* =========================================================
   COSTES HISTÓRICOS DE LAS VENTAS
========================================================= */

function getSaleCost(sale) {
  const saleItems = Array.isArray(sale.items)
    ? sale.items
    : []

  const hasProductSnapshots = saleItems.some(
    (item) =>
      item?.costSnapshot &&
      typeof item.costSnapshot === 'object'
  )

  // Las ventas nuevas utilizan el coste histórico guardado
  // individualmente en cada producto vendido.
  if (hasProductSnapshots) {
    if (
      saleItems.length === 0 ||
      saleItems.some((item) => {
        const snapshot = item?.costSnapshot

        return (
          !snapshot ||
          typeof snapshot !== 'object' ||
          snapshot.complete !== true ||
          snapshot.totalCost === null ||
          snapshot.totalCost === undefined ||
          !Number.isFinite(Number(snapshot.totalCost))
        )
      })
    ) {
      return {
        available: false,
        total: null,
        source: 'productSnapshots',
      }
    }

    const total = saleItems.reduce(
      (sum, item) =>
        sum + Number(item.costSnapshot.totalCost),
      0
    )

    return {
      available: true,
      total: roundMoney(total),
      source: 'productSnapshots',
    }
  }

  // Compatibilidad con ventas antiguas que todavía
  // no tienen fotografías de coste por producto.
  const consumption = sale.inventoryConsumption

  if (!Array.isArray(consumption) || consumption.length === 0) {
    return {
      available: false,
      total: null,
      source: 'inventoryConsumption',
    }
  }

  let total = 0

  for (const item of consumption) {
    const itemCost = getIngredientTotalCost(item)

    if (
      item.costAvailable === false ||
      itemCost === null
    ) {
      return {
        available: false,
        total: null,
        source: 'inventoryConsumption',
      }
    }

    total += itemCost
  }

  return {
    available: true,
    total: roundMoney(total),
    source: 'inventoryConsumption',
  }
}

function getSaleRevenue(sale) {
  const total = Number(sale.total)

  return Number.isFinite(total) ? roundMoney(total) : 0
}

function getSyncLabel(sale) {
  if (sale.syncStatus === 'synced') return 'Confirmada'

  if (sale.syncStatus === 'needs-review') {
    return 'Requiere revisión'
  }

  return 'Pendiente de sincronización'
}

/* =========================================================
   DIAGNÓSTICO DE RECETAS Y COSTES POR PRODUCTO
========================================================= */

function getCurrentRecipes() {
  try {
    const raw = localStorage.getItem(RECIPES_STORAGE_KEY)

    if (!raw) return {}

    const parsed = JSON.parse(raw)

    return parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
      ? parsed
      : {}
  } catch (error) {
    console.error(
      'Error leyendo las recetas para el diagnóstico:',
      error
    )

    return {}
  }
}

function getCurrentRecipeDiagnostics(sales) {
  const recipes = getCurrentRecipes()

  return sales.flatMap((sale) => {
    const items = Array.isArray(sale.items)
      ? sale.items
      : []

    return items.map((item) => {
      const snapshot = item?.costSnapshot || null

      const keys = [
        item?.id,
        item?.clientProductId,
      ]
        .filter(
          (key) =>
            key !== null &&
            key !== undefined &&
            String(key).trim() !== ''
        )
        .map(String)

      const matchedKey = keys.find(
        (key) => Array.isArray(recipes[key])
      )

      const recipe = matchedKey
        ? recipes[matchedKey]
        : null

      return {
        saleNumber:
          sale.saleNumber || sale.id || '—',
        productName:
          item?.name || 'Producto sin nombre',
        productId:
          item?.id || '—',
        clientProductId:
          item?.clientProductId || '—',
        snapshot,
        recipeFound: Boolean(
          recipe && recipe.length > 0
        ),
        recipeKey: matchedKey || null,
        recipeCount: Array.isArray(recipe)
          ? recipe.length
          : 0,
        recipe,
        checkedKeys: keys,
      }
    })
  })
}

function formatDiagnosticValue(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return '—'
  }

  return String(value)
}

function formatDiagnosticMoney(value) {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    return 'Sin coste'
  }

  return money(value)
}

/* =========================================================
   FECHAS Y PERÍODOS
========================================================= */

function getDateRange(period, customFrom, customTo) {
  const today = getLocalDate(new Date())
  const now = new Date()

  if (period === 'today') {
    return { from: today, to: today }
  }

  if (period === 'week') {
    const start = new Date(now)
    const day = start.getDay()
    const difference = day === 0 ? 6 : day - 1

    start.setDate(start.getDate() - difference)

    return {
      from: getLocalDate(start),
      to: today,
    }
  }

  if (period === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)

    return {
      from: getLocalDate(start),
      to: today,
    }
  }

  if (period === 'custom') {
    return {
      from: customFrom,
      to: customTo,
    }
  }

  return {
    from: '',
    to: '',
  }
}

function getPeriodLabel(period) {
  const labels = {
    today: 'Hoy',
    week: 'Esta semana',
    month: 'Este mes',
    all: 'Todo el historial',
    custom: 'Período personalizado',
  }

  return labels[period] || 'Período'
}

/* =========================================================
   TARJETAS DE INDICADORES
========================================================= */

function MetricCard({ title, value, description, icon }) {
  return (
    <div className="rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-gray-500">
            {title}
          </p>

          <p className="mt-2 text-2xl font-extrabold tracking-tight text-[#26332d]">
            {value}
          </p>

          <p className="mt-2 text-xs text-gray-400">
            {description}
          </p>
        </div>

        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#f5f3ee] text-xl">
          {icon}
        </div>
      </div>
    </div>
  )
}

/* =========================================================
   GRÁFICO DE ANILLO INTERACTIVO
========================================================= */

function DonutChart({
  segments,
  centerValue,
  centerLabel,
  emptyMessage,
}) {
  const [selectedIndex, setSelectedIndex] = useState(null)

  const validSegments = segments.filter(
    (segment) =>
      Number.isFinite(Number(segment.value)) &&
      Number(segment.value) > 0
  )

  const total = validSegments.reduce(
    (sum, segment) => sum + Number(segment.value),
    0
  )

  const circumference = 2 * Math.PI * 72

  const selectedSegment =
    selectedIndex !== null
      ? validSegments[selectedIndex]
      : null

  if (validSegments.length === 0 || total <= 0) {
    return (
      <div className="flex min-h-[270px] flex-col items-center justify-center gap-3 text-center">
        <div className="flex h-36 w-36 items-center justify-center rounded-full border-[18px] border-[#f0eee8]">
          <span className="text-3xl text-gray-300">◎</span>
        </div>

        <p className="max-w-xs text-sm text-gray-400">
          {emptyMessage}
        </p>
      </div>
    )
  }

  let accumulatedPercentage = 0

  const chartSegments = validSegments.map((segment) => {
    const segmentPercentage =
      (Number(segment.value) / total) * 100

    const dashLength =
      (segmentPercentage / 100) * circumference

    const dashOffset =
      -(accumulatedPercentage / 100) * circumference

    accumulatedPercentage += segmentPercentage

    return {
      ...segment,
      percentage: segmentPercentage,
      dashLength,
      dashOffset,
    }
  })

  const selectedPercentage = selectedSegment
    ? (Number(selectedSegment.value) / total) * 100
    : null

  return (
    <div className="flex flex-col items-center">
      <div className="relative mx-auto h-56 w-56 max-w-full">
        <svg
          viewBox="0 0 200 200"
          className="h-full w-full -rotate-90 overflow-visible"
          role="img"
          aria-label="Gráfico de anillo interactivo"
        >
          <circle
            cx="100"
            cy="100"
            r="72"
            fill="none"
            stroke="#f0eee8"
            strokeWidth="25"
          />

          {chartSegments.map((segment, index) => (
            <circle
              key={`${segment.label}-${index}`}
              cx="100"
              cy="100"
              r="72"
              fill="none"
              stroke={segment.color}
              strokeWidth={
                selectedIndex === index ? 31 : 25
              }
              strokeDasharray={`${segment.dashLength} ${
                circumference - segment.dashLength
              }`}
              strokeDashoffset={segment.dashOffset}
              strokeLinecap="butt"
              className="cursor-pointer transition-all duration-1000 ease-out"
              onClick={() =>
                setSelectedIndex(
                  selectedIndex === index ? null : index
                )
              }
              style={{
                transition:
                  'stroke-dasharray 1s ease, stroke-dashoffset 1s ease, stroke-width 250ms ease',
              }}
            >
              <title>
                {segment.label}: {money(segment.value)}
              </title>
            </circle>
          ))}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
          {selectedSegment ? (
            <>
              <span className="text-xs font-semibold text-gray-500">
                {selectedSegment.label}
              </span>

              <span className="mt-1 text-xl font-extrabold text-[#26332d]">
                {money(selectedSegment.value)}
              </span>

              <span className="mt-1 text-xs text-gray-400">
                {percentage(selectedPercentage)}
              </span>
            </>
          ) : (
            <>
              <span className="text-xl font-extrabold tracking-tight text-[#26332d]">
                {centerValue}
              </span>

              <span className="mt-1 text-xs text-gray-400">
                {centerLabel}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="mt-5 grid w-full grid-cols-1 gap-2">
        {chartSegments.map((segment, index) => (
          <button
            key={`${segment.label}-legend-${index}`}
            type="button"
            onClick={() =>
              setSelectedIndex(
                selectedIndex === index ? null : index
              )
            }
            className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition ${
              selectedIndex === index
                ? 'bg-[#f0eee8] ring-1 ring-[#d8d2c5]'
                : 'hover:bg-[#f8f7f3]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: segment.color }}
              />

              <span className="truncate text-sm font-medium text-[#26332d]">
                {segment.label}
              </span>
            </span>

            <span className="shrink-0 text-right">
              <span className="block text-sm font-bold text-[#26332d]">
                {money(segment.value)}
              </span>

              <span className="block text-xs text-gray-400">
                {percentage(segment.percentage)}
              </span>
            </span>
          </button>
        ))}
      </div>

      <p className="mt-3 text-center text-[11px] text-gray-400">
        Selecciona un segmento para consultar sus datos
      </p>
    </div>
  )
}

/* =========================================================
   GRÁFICO DE EVOLUCIÓN
========================================================= */

function EvolutionChart({ data }) {
  const width = 720
  const height = 270
  const paddingLeft = 48
  const paddingRight = 20
  const paddingTop = 25
  const paddingBottom = 42

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-gray-400">
        No hay ventas con costes completos para mostrar en este período.
      </div>
    )
  }

  const values = data.flatMap((item) => [
    item.revenue,
    item.cost,
    item.profit,
  ])

  const minimum = Math.min(0, ...values)
  const maximum = Math.max(1, ...values)

  const range = maximum - minimum || 1

  const chartWidth = width - paddingLeft - paddingRight
  const chartHeight = height - paddingTop - paddingBottom

  const x = (index) =>
    paddingLeft +
    (data.length === 1
      ? chartWidth / 2
      : (index / (data.length - 1)) * chartWidth)

  const y = (value) =>
    paddingTop +
    ((maximum - value) / range) * chartHeight

  const createPoints = (key) =>
    data
      .map((item, index) => `${x(index)},${y(item[key])}`)
      .join(' ')

  const zeroY = y(0)

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto min-w-[560px] w-full"
        role="img"
        aria-label="Evolución de ingresos, costes y beneficio bruto"
      >
        {[0, 1, 2, 3].map((step) => {
          const value = minimum + (range / 3) * step
          const lineY = y(value)

          return (
            <g key={step}>
              <line
                x1={paddingLeft}
                y1={lineY}
                x2={width - paddingRight}
                y2={lineY}
                stroke="#e8e4da"
                strokeDasharray="4 4"
              />

              <text
                x={paddingLeft - 8}
                y={lineY + 4}
                textAnchor="end"
                fontSize="10"
                fill="#8b8b83"
              >
                {Math.round(value)}€
              </text>
            </g>
          )
        })}

        <line
          x1={paddingLeft}
          y1={zeroY}
          x2={width - paddingRight}
          y2={zeroY}
          stroke="#bdb8ac"
        />

        <polyline
          points={createPoints('revenue')}
          fill="none"
          stroke="#2877c7"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <polyline
          points={createPoints('cost')}
          fill="none"
          stroke="#d58a32"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <polyline
          points={createPoints('profit')}
          fill="none"
          stroke="#39865c"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {data.map((item, index) => (
          <g key={item.date}>
            <circle
              cx={x(index)}
              cy={y(item.revenue)}
              r="3.5"
              fill="#2877c7"
            />

            <circle
              cx={x(index)}
              cy={y(item.cost)}
              r="3.5"
              fill="#d58a32"
            />

            <circle
              cx={x(index)}
              cy={y(item.profit)}
              r="3.5"
              fill="#39865c"
            />

            <text
              x={x(index)}
              y={height - 15}
              textAnchor="middle"
              fontSize="10"
              fill="#8b8b83"
            >
              {item.label}
            </text>
          </g>
        ))}
      </svg>

      <div className="mt-3 flex flex-wrap gap-5 text-xs text-gray-600">
        <span className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2877c7]" />
          Ingresos
        </span>

        <span className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#d58a32]" />
          Costes
        </span>

        <span className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#39865c]" />
          Beneficio bruto
        </span>
      </div>
    </div>
  )
}

/* =========================================================
   COMPONENTE PRINCIPAL
========================================================= */

function Profitability() {
  const [sales, setSales] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')

  const [period, setPeriod] = useState('month')
  const [customFrom, setCustomFrom] = useState(
    getLocalDate(new Date())
  )
  const [customTo, setCustomTo] = useState(
    getLocalDate(new Date())
  )

  const refreshSales = useCallback(async (showLoading = false) => {
    if (showLoading) {
      setRefreshing(true)
    }

    const localSales = getSavedSales()
    setSales(localSales)

    if (!navigator.onLine) {
      setLoading(false)
      setRefreshing(false)
      setError(
        'Sin conexión. Mostrando los datos guardados en este dispositivo.'
      )
      return
    }

    try {
      const remoteSales = await getRemoteSales()
      const latestLocalSales = getSavedSales()

      const merged = mergeSales(
        latestLocalSales,
        remoteSales
      )

      setSales(merged)
      setError('')
    } catch (err) {
      console.error('Error al actualizar Rentabilidad:', err)

      setError(
        'No se pudieron actualizar las ventas. Se muestran los datos locales disponibles.'
      )
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    refreshSales()

    const handleFocus = () => {
      refreshSales()
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshSales()
      }
    }

    window.addEventListener('focus', handleFocus)

    document.addEventListener(
      'visibilitychange',
      handleVisibility
    )

    return () => {
      window.removeEventListener('focus', handleFocus)

      document.removeEventListener(
        'visibilitychange',
        handleVisibility
      )
    }
  }, [refreshSales])

  const dateRange = useMemo(
    () => getDateRange(period, customFrom, customTo),
    [period, customFrom, customTo]
  )

  const filteredSales = useMemo(() => {
    return sales.filter((sale) => {
      if (isCancelled(sale)) return false

      const date = getLocalDate(sale.date)

      if (!date) return false

      if (dateRange.from && date < dateRange.from) {
        return false
      }

      if (dateRange.to && date > dateRange.to) {
        return false
      }

      return true
    })
  }, [sales, dateRange])

  const confirmedSales = useMemo(
    () =>
      filteredSales.filter(
        (sale) => sale.syncStatus === 'synced'
      ),
    [filteredSales]
  )

  const provisionalSales = useMemo(
    () =>
      filteredSales.filter(
        (sale) => sale.syncStatus !== 'synced'
      ),
    [filteredSales]
  )

  const costDiagnostics = useMemo(
    () => getCurrentRecipeDiagnostics(confirmedSales),
    [confirmedSales]
  )

  const analysis = useMemo(() => {
    const costedSales = confirmedSales
      .map((sale) => ({
        sale,
        revenue: getSaleRevenue(sale),
        cost: getSaleCost(sale),
      }))
      .filter((item) => item.cost.available)

    const revenue = roundMoney(
      confirmedSales.reduce(
        (sum, sale) => sum + getSaleRevenue(sale),
        0
      )
    )

    const costedRevenue = roundMoney(
      costedSales.reduce(
        (sum, item) => sum + item.revenue,
        0
      )
    )

    const costs = roundMoney(
      costedSales.reduce(
        (sum, item) => sum + item.cost.total,
        0
      )
    )

    const profit = roundMoney(costedRevenue - costs)

    const margin =
      costedRevenue > 0
        ? (profit / costedRevenue) * 100
        : 0

    const incompleteSales =
      confirmedSales.length - costedSales.length

    // Distribución por ingrediente a partir de las fotografías
    // históricas de cada producto vendido.
    const ingredientTotals = new Map()

    costedSales.forEach(({ sale }) => {
      const saleItems = Array.isArray(sale.items)
        ? sale.items
        : []

      const hasSnapshots = saleItems.some(
        (item) =>
          item?.costSnapshot &&
          typeof item.costSnapshot === 'object'
      )

      const ingredientEntries = hasSnapshots
        ? saleItems.flatMap((saleItem) =>
            getSnapshotIngredients(saleItem?.costSnapshot)
          )
        : Array.isArray(sale.inventoryConsumption)
          ? sale.inventoryConsumption
          : []

      ingredientEntries.forEach((ingredient) => {
        if (!isIngredientCostAvailable(ingredient)) return

        const itemCost = getIngredientTotalCost(ingredient)

        if (itemCost === null) return

        const name = getIngredientName(ingredient)

        const current = ingredientTotals.get(name) || 0

        ingredientTotals.set(
          name,
          current + itemCost
        )
      })
    })

    const allIngredients = Array.from(
      ingredientTotals.entries()
    )
      .map(([name, cost]) => ({
        name,
        cost: roundMoney(cost),
      }))
      .sort((a, b) => b.cost - a.cost)

    const mainIngredients = allIngredients.slice(0, 7)
    const otherIngredients = allIngredients.slice(7)

    const otherCost = roundMoney(
      otherIngredients.reduce(
        (sum, item) => sum + item.cost,
        0
      )
    )

    const ingredients = [
      ...mainIngredients,
      ...(otherCost > 0
        ? [{ name: 'Otros', cost: otherCost }]
        : []),
    ]

    const dailyTotals = new Map()

    costedSales.forEach(({ sale, revenue: saleRevenue, cost }) => {
      const date = getLocalDate(sale.date)

      if (!dailyTotals.has(date)) {
        dailyTotals.set(date, {
          date,
          revenue: 0,
          cost: 0,
          profit: 0,
        })
      }

      const day = dailyTotals.get(date)

      day.revenue += saleRevenue
      day.cost += cost.total
      day.profit += saleRevenue - cost.total
    })

    const evolution = Array.from(dailyTotals.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map((item) => ({
        ...item,
        revenue: roundMoney(item.revenue),
        cost: roundMoney(item.cost),
        profit: roundMoney(item.profit),
        label: item.date.slice(5).replace('-', '/'),
      }))

    let incomeSegments = []

    if (costedRevenue > 0 && profit >= 0) {
      incomeSegments = [
        {
          label: 'Coste de ingredientes',
          value: costs,
          color: '#d58a32',
        },
        {
          label: 'Beneficio bruto',
          value: profit,
          color: '#39865c',
        },
      ]
    } else if (costedRevenue > 0 && profit < 0) {
      incomeSegments = [
        {
          label: 'Coste cubierto por ingresos',
          value: costedRevenue,
          color: '#d58a32',
        },
        {
          label: 'Coste por encima de ingresos',
          value: Math.abs(profit),
          color: '#c84d45',
        },
      ]
    }

    const ingredientColors = [
      '#d58a32',
      '#2877c7',
      '#39865c',
      '#9b75b5',
      '#d16f78',
      '#5d9c9b',
      '#8b8b83',
      '#b7a58a',
    ]

    const ingredientSegments = ingredients.map(
      (item, index) => ({
        label: item.name,
        value: item.cost,
        color: ingredientColors[index % ingredientColors.length],
      })
    )

    return {
      revenue,
      costedRevenue,
      costs,
      profit,
      margin,
      costedSalesCount: costedSales.length,
      incompleteSales,
      ingredients,
      evolution,
      incomeSegments,
      ingredientSegments,
    }
  }, [confirmedSales])

  const pendingCount = provisionalSales.filter(
    (sale) => sale.syncStatus !== 'needs-review'
  ).length

  const reviewCount = provisionalSales.filter(
    (sale) => sale.syncStatus === 'needs-review'
  ).length

  const costCoverage =
    confirmedSales.length > 0
      ? (analysis.costedSalesCount / confirmedSales.length) * 100
      : 0

  const hasLoss = analysis.profit < 0

  return (
    <main className="mx-auto max-w-7xl px-4 pb-10 pt-6 sm:px-6 lg:px-10">
      {/* Encabezado */}
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-[#26332d]">
            Rentabilidad
          </h2>

          <p className="mt-1 text-sm text-gray-500">
            Análisis de ingresos, costes y beneficio bruto de Lubinin
          </p>
        </div>

        <button
          type="button"
          onClick={() => refreshSales(true)}
          disabled={refreshing}
          className="rounded-xl bg-[#26332d] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#35483e] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {refreshing ? 'Actualizando...' : '↻ Actualizar datos'}
        </button>
      </div>

      {/* Filtros */}
      <section className="mb-6 rounded-2xl border border-[#e8e4da] bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold text-[#26332d]">
            Período de análisis
          </p>

          <span className="text-xs text-gray-400">
            {getPeriodLabel(period)}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'today', label: 'Hoy' },
            { id: 'week', label: 'Esta semana' },
            { id: 'month', label: 'Este mes' },
            { id: 'all', label: 'Todo' },
            { id: 'custom', label: 'Personalizado' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPeriod(item.id)}
              className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                period === item.id
                  ? 'bg-[#26332d] text-white'
                  : 'bg-[#f5f3ee] text-gray-600 hover:bg-[#eeece5]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {period === 'custom' && (
          <div className="mt-4 flex flex-wrap items-end gap-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                Desde
              </span>

              <input
                type="date"
                value={customFrom}
                max={customTo || undefined}
                onChange={(event) =>
                  setCustomFrom(event.target.value)
                }
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-500">
                Hasta
              </span>

              <input
                type="date"
                value={customTo}
                min={customFrom || undefined}
                onChange={(event) =>
                  setCustomTo(event.target.value)
                }
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
        )}
      </section>

      {error && (
        <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-[#e8e4da] bg-white p-12 text-center text-sm text-gray-500">
          Cargando datos de ventas...
        </div>
      ) : (
        <>
          {/* Indicadores */}
          <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              title="Facturación confirmada"
              value={money(analysis.revenue)}
              description={`${confirmedSales.length} ventas confirmadas`}
              icon="💶"
            />

            <MetricCard
              title="Coste de ingredientes"
              value={money(analysis.costs)}
              description={`${analysis.costedSalesCount} ventas con coste completo`}
              icon="🧾"
            />

            <MetricCard
              title="Beneficio bruto calculado"
              value={money(analysis.profit)}
              description="Solo ventas con costes completos"
              icon="📈"
            />

            <MetricCard
              title="Margen bruto"
              value={percentage(analysis.margin)}
              description="Sobre ingresos de ventas costeadas"
              icon="🎯"
            />
          </section>

          {/* Cobertura de costes */}
          <section className="mb-6 rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <div>
                <h3 className="font-bold text-[#26332d]">
                  Cobertura de costes históricos
                </h3>

                <p className="mt-1 text-xs text-gray-500">
                  Porcentaje de ventas confirmadas que tienen todos sus costes registrados
                </p>
              </div>

              <p className="text-lg font-extrabold text-[#26332d]">
                {percentage(costCoverage)}
              </p>
            </div>

            <div className="mt-3 h-3 overflow-hidden rounded-full bg-[#f0eee8]">
              <div
                className="h-full rounded-full bg-[#39865c] transition-all duration-700"
                style={{ width: `${costCoverage}%` }}
              />
            </div>

            {analysis.incompleteSales > 0 && (
              <p className="mt-3 text-sm text-amber-700">
                {analysis.incompleteSales} ventas confirmadas no tienen todos los costes disponibles. No se incluyen en el beneficio bruto calculado.
              </p>
            )}

            {confirmedSales.length === 0 && (
              <p className="mt-3 text-sm text-gray-500">
                Todavía no hay ventas confirmadas en este período.
              </p>
            )}
          </section>

          {/* Diagnóstico de costes por producto */}
          <section className="mb-6 rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
            <div className="mb-4">
              <h3 className="font-bold text-[#26332d]">
                Diagnóstico de costes por producto
              </h3>

              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                Comprueba los costes históricos guardados en cada venta y los compara con las recetas actuales de Almacén. Las recetas actuales no modifican las ventas históricas.
              </p>
            </div>

            {costDiagnostics.length === 0 ? (
              <div className="rounded-xl bg-[#f5f3ee] p-4 text-sm text-gray-500">
                No hay productos de ventas confirmadas en este período para diagnosticar.
              </div>
            ) : (
              <div className="space-y-3">
                {costDiagnostics.map((item, index) => {
                  const snapshot = item.snapshot
                  const ingredients = getSnapshotIngredients(snapshot)
                  const complete = snapshot?.complete === true

                  return (
                    <div
                      key={`${item.saleNumber}-${item.productId}-${index}`}
                      className="rounded-xl border border-[#eeeae2] p-4"
                    >
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <div>
                          <p className="font-bold text-[#26332d]">
                            {item.productName}
                          </p>

                          <p className="mt-1 text-xs text-gray-500">
                            Venta: {item.saleNumber}
                          </p>
                        </div>

                        <span
                          className={`inline-flex w-fit rounded-full px-3 py-1 text-xs font-semibold ${
                            complete
                              ? 'bg-green-50 text-green-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {complete
                            ? 'Coste completo'
                            : snapshot?.reason ||
                              snapshot?.status ||
                              'Sin fotografía de coste'}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                        <div className="rounded-lg bg-[#f8f7f3] p-3">
                          <span className="block text-gray-400">
                            ID del producto
                          </span>

                          <strong className="mt-1 block break-all text-[#26332d]">
                            {formatDiagnosticValue(item.productId)}
                          </strong>
                        </div>

                        <div className="rounded-lg bg-[#f8f7f3] p-3">
                          <span className="block text-gray-400">
                            Client product ID
                          </span>

                          <strong className="mt-1 block break-all text-[#26332d]">
                            {formatDiagnosticValue(item.clientProductId)}
                          </strong>
                        </div>
                      </div>

                      <div className="mt-3 rounded-lg bg-[#f8f7f3] p-3">
                        <p className="text-xs font-semibold text-[#26332d]">
                          Comprobación de receta actual
                        </p>

                        {item.recipeFound ? (
                          <p className="mt-1 text-xs text-green-700">
                            Se encontró una receta con la clave{' '}
                            <strong>{item.recipeKey}</strong>, con{' '}
                            {item.recipeCount} ingredientes.
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-amber-800">
                            No se encontró una receta actual con los identificadores comprobados:{' '}
                            <strong>
                              {item.checkedKeys.length > 0
                                ? item.checkedKeys.join(', ')
                                : 'No hay identificadores disponibles'}
                            </strong>
                            .
                          </p>
                        )}
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div className="rounded-lg border border-[#eeeae2] p-3">
                          <span className="block text-xs text-gray-400">
                            Coste unitario histórico
                          </span>

                          <strong className="mt-1 block text-sm text-[#26332d]">
                            {formatDiagnosticMoney(
                              snapshot?.unitCost
                            )}
                          </strong>
                        </div>

                        <div className="rounded-lg border border-[#eeeae2] p-3">
                          <span className="block text-xs text-gray-400">
                            Coste total histórico
                          </span>

                          <strong className="mt-1 block text-sm text-[#26332d]">
                            {formatDiagnosticMoney(
                              snapshot?.totalCost
                            )}
                          </strong>
                        </div>

                        <div className="rounded-lg border border-[#eeeae2] p-3">
                          <span className="block text-xs text-gray-400">
                            Estado histórico
                          </span>

                          <strong className="mt-1 block text-sm text-[#26332d]">
                            {formatDiagnosticValue(
                              snapshot?.status
                            )}
                          </strong>
                        </div>
                      </div>

                      {ingredients.length > 0 && (
                        <div className="mt-4">
                          <p className="mb-2 text-xs font-bold text-[#26332d]">
                            Ingredientes guardados en la venta
                          </p>

                          <div className="space-y-2">
                            {ingredients.map(
                              (ingredient, ingredientIndex) => {
                                const quantity =
                                  getIngredientQuantity(ingredient)

                                const unit =
                                  getIngredientUnit(ingredient)

                                const ingredientCost =
                                  getIngredientTotalCost(ingredient)

                                const ingredientAvailable =
                                  isIngredientCostAvailable(ingredient)

                                return (
                                  <div
                                    key={`${ingredient.ingredientId || getIngredientName(ingredient)}-${ingredientIndex}`}
                                    className="flex flex-col justify-between gap-1 rounded-lg bg-[#f8f7f3] px-3 py-2 sm:flex-row sm:items-center"
                                  >
                                    <div>
                                      <p className="text-xs font-semibold text-[#26332d]">
                                        {getIngredientName(ingredient)}
                                      </p>

                                      <p className="mt-1 text-[11px] text-gray-500">
                                        ID: {formatDiagnosticValue(
                                          ingredient.ingredientId
                                        )}
                                        {' · '}
                                        Cantidad: {formatDiagnosticValue(
                                          quantity
                                        )}
                                        {unit ? ` ${unit}` : ''}
                                      </p>
                                    </div>

                                    <div className="text-left sm:text-right">
                                      <p className="text-xs font-bold text-[#26332d]">
                                        {ingredientAvailable
                                          ? money(ingredientCost)
                                          : 'Coste no disponible'}
                                      </p>

                                      <p className="text-[11px] text-gray-400">
                                        {ingredient.status ||
                                          (ingredientAvailable
                                            ? 'Coste registrado'
                                            : 'Pendiente de coste')}
                                      </p>
                                    </div>
                                  </div>
                                )
                              }
                            )}
                          </div>
                        </div>
                      )}

                      {!snapshot && (
                        <p className="mt-3 text-xs text-amber-800">
                          Esta línea de venta no tiene un costSnapshot guardado.
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Gráficos de anillo */}
          <section className="mb-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
              <div className="mb-4">
                <h3 className="font-bold text-[#26332d]">
                  Distribución de ingresos
                </h3>

                <p className="mt-1 text-xs text-gray-500">
                  Qué parte de los ingresos de ventas costeadas se destina a ingredientes y qué parte queda como beneficio bruto
                </p>
              </div>

              <DonutChart
                segments={analysis.incomeSegments}
                centerValue={
                  analysis.costedSalesCount > 0
                    ? money(analysis.costedRevenue)
                    : '—'
                }
                centerLabel={
                  hasLoss
                    ? 'Ingresos costeados'
                    : 'Ingresos analizados'
                }
                emptyMessage="No hay ventas con costes completos para calcular esta distribución."
              />

              {analysis.costedSalesCount > 0 && (
                <div
                  className={`mt-4 rounded-xl p-3 text-xs leading-relaxed ${
                    hasLoss
                      ? 'bg-red-50 text-red-700'
                      : 'bg-[#f5f3ee] text-gray-600'
                  }`}
                >
                  {hasLoss
                    ? `Los costes de ingredientes superan los ingresos en ${money(Math.abs(analysis.profit))}. El resultado es una pérdida bruta.`
                    : `El beneficio bruto calculado es ${money(analysis.profit)} sobre ${money(analysis.costedRevenue)} de ingresos con costes completos.`}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
              <div className="mb-4">
                <h3 className="font-bold text-[#26332d]">
                  Costes por ingrediente
                </h3>

                <p className="mt-1 text-xs text-gray-500">
                  Distribución de los ingredientes que más coste generan en las ventas analizadas
                </p>
              </div>

              <DonutChart
                segments={analysis.ingredientSegments}
                centerValue={
                  analysis.costedSalesCount > 0
                    ? money(analysis.costs)
                    : '—'
                }
                centerLabel="Coste total"
                emptyMessage="Todavía no hay costes de ingredientes disponibles para mostrar."
              />
            </div>
          </section>

          {/* Evolución */}
          <section className="mb-6 rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
            <div className="mb-5">
              <h3 className="font-bold text-[#26332d]">
                Evolución de rentabilidad
              </h3>

              <p className="mt-1 text-xs text-gray-500">
                Ingresos, costes y beneficio bruto de las últimas 14 fechas con ventas costeadas
              </p>
            </div>

            <EvolutionChart data={analysis.evolution} />
          </section>

          {/* Resumen de sincronización */}
          <section className="mb-6 rounded-2xl border border-[#e8e4da] bg-white p-5 shadow-sm">
            <h3 className="font-bold text-[#26332d]">
              Estado de las ventas
            </h3>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-green-50 p-4">
                <p className="text-xs font-medium text-green-700">
                  Confirmadas
                </p>

                <p className="mt-1 text-2xl font-extrabold text-green-800">
                  {confirmedSales.length}
                </p>
              </div>

              <div className="rounded-xl bg-amber-50 p-4">
                <p className="text-xs font-medium text-amber-700">
                  Pendientes
                </p>

                <p className="mt-1 text-2xl font-extrabold text-amber-800">
                  {pendingCount}
                </p>
              </div>

              <div className="rounded-xl bg-red-50 p-4">
                <p className="text-xs font-medium text-red-700">
                  Requieren revisión
                </p>

                <p className="mt-1 text-2xl font-extrabold text-red-800">
                  {reviewCount}
                </p>
              </div>
            </div>

            {provisionalSales.length > 0 && (
              <p className="mt-4 text-xs text-gray-500">
                Las ventas pendientes y las que requieren revisión no se incluyen en los indicadores de rentabilidad confirmada.
              </p>
            )}
          </section>

          {/* Tabla de ventas */}
          <section className="overflow-hidden rounded-2xl border border-[#e8e4da] bg-white shadow-sm">
            <div className="border-b border-[#e8e4da] p-5">
              <h3 className="font-bold text-[#26332d]">
                Detalle de ventas
              </h3>

              <p className="mt-1 text-xs text-gray-500">
                Ventas no canceladas del período seleccionado
              </p>
            </div>

            {filteredSales.length === 0 ? (
              <div className="p-10 text-center text-sm text-gray-400">
                No hay ventas para el período seleccionado.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-[#f5f3ee] text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-5 py-3">Fecha</th>
                      <th className="px-5 py-3">Venta</th>
                      <th className="px-5 py-3">Estado</th>
                      <th className="px-5 py-3 text-right">Ingresos</th>
                      <th className="px-5 py-3 text-right">Coste</th>
                      <th className="px-5 py-3 text-right">Beneficio bruto</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[#eeeae2]">
                    {filteredSales
                      .slice()
                      .sort(
                        (a, b) =>
                          new Date(b.date) - new Date(a.date)
                      )
                      .map((sale) => {
                        const cost = getSaleCost(sale)
                        const revenue = getSaleRevenue(sale)

                        const confirmed =
                          sale.syncStatus === 'synced'

                        const profit =
                          confirmed && cost.available
                            ? roundMoney(revenue - cost.total)
                            : null

                        return (
                          <tr key={sale.id || sale.clientSaleId}>
                            <td className="whitespace-nowrap px-5 py-4 text-gray-600">
                              {getLocalDate(sale.date)}
                            </td>

                            <td className="px-5 py-4 font-semibold text-[#26332d]">
                              {sale.saleNumber || sale.id || 'Venta'}
                            </td>

                            <td className="px-5 py-4">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                                  confirmed
                                    ? 'bg-green-50 text-green-700'
                                    : sale.syncStatus === 'needs-review'
                                      ? 'bg-red-50 text-red-700'
                                      : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {getSyncLabel(sale)}
                              </span>
                            </td>

                            <td className="px-5 py-4 text-right font-semibold text-[#26332d]">
                              {money(revenue)}
                            </td>

                            <td className="px-5 py-4 text-right text-gray-600">
                              {confirmed && cost.available
                                ? money(cost.total)
                                : 'No disponible'}
                            </td>

                            <td className="px-5 py-4 text-right font-bold">
                              {profit !== null ? (
                                <span
                                  className={
                                    profit >= 0
                                      ? 'text-green-700'
                                      : 'text-red-600'
                                  }
                                >
                                  {money(profit)}
                                </span>
                              ) : (
                                <span className="font-normal text-gray-400">
                                  No calculable
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Aclaración contable */}
          <div className="mt-5 rounded-xl bg-[#eeece5] p-4 text-xs leading-relaxed text-gray-600">
            <strong className="text-[#26332d]">
              Cómo se calcula:
            </strong>{' '}
            el beneficio bruto resta a los ingresos de las ventas confirmadas
            el coste histórico de ingredientes de las ventas que tienen todos
            sus costes registrados. Las ventas nuevas utilizan el coste
            guardado por producto en el momento de la venta. Las ventas
            antiguas utilizan el consumo histórico del almacén cuando está
            disponible. No incluye combustible, tasas de ferias,
            mantenimiento, comisiones bancarias ni otros gastos generales.
            Las ventas canceladas quedan excluidas. Las ventas sin costes
            completos no se utilizan en los gráficos de distribución ni en
            el cálculo del beneficio bruto.
          </div>
        </>
      )}
    </main>
  )
}

export default Profitability