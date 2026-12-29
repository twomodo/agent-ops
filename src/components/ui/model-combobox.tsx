"use client"

import { Check, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { cn } from "@/lib/cn"

export interface ModelOption {
  readonly id: string
  readonly providerId?: string
  readonly available?: boolean
}

interface ModelComboboxProps {
  readonly id?: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly options: ReadonlyArray<ModelOption>
  readonly placeholder: string
  readonly searchPlaceholder: string
  readonly emptyLabel: string
  readonly useCustomLabel: (query: string) => string
  readonly pageLabel: (page: number, totalPages: number) => string
  readonly allowClear?: boolean
  readonly clearLabel?: string
  readonly pageSize?: number
}

export function ModelCombobox({
  id,
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  emptyLabel,
  useCustomLabel,
  pageLabel,
  allowClear = false,
  clearLabel,
  pageSize = 10,
}: ModelComboboxProps): React.ReactElement {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const containerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside)
      searchInputRef.current?.focus()
    }
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => opt.id.toLowerCase().includes(q))
  }, [options, query])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize
    return filtered.slice(start, start + pageSize)
  }, [filtered, pageSize, safePage])

  const trimmedQuery = query.trim()
  const exactMatch = useMemo(
    () => options.some((o) => o.id.toLowerCase() === trimmedQuery.toLowerCase()),
    [options, trimmedQuery],
  )

  function selectValue(next: string) {
    onChange(next)
    setOpen(false)
    setQuery("")
    setPage(1)
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-start text-sm text-foreground transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={cn("truncate font-mono text-xs", !value && "font-sans text-muted-foreground")}>
          {value || placeholder}
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>

      {open && (
        <div className="absolute z-50 mt-1.5 w-full rounded-lg border border-border bg-card shadow-lg">
          <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <div className="max-h-60 overflow-y-auto p-1">
            {allowClear && value && (
              <button
                type="button"
                onClick={() => selectValue("")}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-start text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              >
                <span>{clearLabel ?? placeholder}</span>
              </button>
            )}

            {trimmedQuery && !exactMatch && (
              <button
                type="button"
                onClick={() => selectValue(trimmedQuery)}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-start text-xs text-primary hover:bg-primary/10"
              >
                <span className="truncate font-mono">{useCustomLabel(trimmedQuery)}</span>
              </button>
            )}

            {pageItems.length === 0 ? (
              <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">{emptyLabel}</p>
            ) : (
              pageItems.map((opt) => {
                const selected = opt.id === value
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => selectValue(opt.id)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-start font-mono text-xs transition-colors hover:bg-accent hover:text-accent-foreground",
                      selected && "bg-primary/10 text-primary",
                    )}
                  >
                    <span className="truncate">{opt.id}</span>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                )
              })
            )}
          </div>

          {filtered.length > pageSize && (
            <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5 text-[11px] text-muted-foreground">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-accent disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5 rtl:rotate-180" />
              </button>
              <span className="font-mono">{pageLabel(safePage, totalPages)}</span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-accent disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
